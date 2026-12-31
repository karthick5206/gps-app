import type { PhoneAttendanceDto, PhoneAttendanceMonthDto, PhoneAttention, PhoneRequestsDto, PhoneVisitsDto, SafeCheckinKind, VisitOutcome } from '@veetracer/shared';
import { VISIT_MIN_SEC } from '@veetracer/shared';
import { companyFeatures } from '../common/company-features';
import { addDays, isDayKey, localDayKey, localMidnight } from '../summarizer/tz';
import { AttendanceService, type PhonePunchInput } from '../attendance/attendance.service';
import { AttendanceRequestsService, type RequestBody } from '../attendance/attendance-requests.service';
import { StaffNoticesService } from '../attendance/staff-notices.service';
import { renderMonthPdf } from '../attendance/month-pdf';
import type { PhoneHolidaysDto, PhoneNoticeDto, TrackerAppVersionInfo } from '@veetracer/shared';
import { BadRequestException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException, ServiceUnavailableException, Optional } from '@nestjs/common';
import { MobileTrackerStatusDto, sanitizeTrackerEvents, sanitizeTrackerHealth, TrackerEventKind, TrackerHealth } from '@veetracer/shared';
import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import { AuthContext } from '../access/auth-context';
import { OfflineAlertService } from '../alerts/offline-alerts.service';
import { AuditService } from '../audit/audit.service';
import { MailerService, MailResult } from '../auth/mailer.service';
import { outcome } from '../notifier/delivery-outcome';
import { deviceScopeWhere } from '../access/access-rules';
import { PrismaService } from '../prisma/prisma.service';
import { positionsStreamMaxLen, RedisKeys } from '../redis/keys';
import { RedisService } from '../redis/redis.service';
import { SystemMessagesService } from '../templates/system-messages.service';
import { TrackerSelfService } from './self-service';
import { trackerPhotoFeatures } from '../photo-features/photo-features';
import { ObjectPhotosService } from '../object-photos/object-photos.service';
import type { ObjectPhotoState } from '../object-photos/object-photos.service';
import type { UploadedPhoto } from '../object-photos/object-photo-image';
import type { ObjectPhotoSize } from '@veetracer/shared';
import type { StreamableFile } from '@nestjs/common';
import {
  CODE_MAX_ATTEMPTS,
  CODE_MAX_PER_DAY,
  CODE_RESEND_MS,
  CODE_TTL_MS,
  codeRecipients,
  DEFAULT_TRACKER_CONFIG,
  formatMobile,
  trackerOnOffChanges,
  isDifferentPhone,
  maskEmail,
  MAX_POINTS_PER_CALL,
  MOBILE_MODEL_PROTOCOL,
  normalizeMobile,
  parsePoint,
  rejectReason,
  roughSpikes,
  summarizeRejected,
  toNormalized,
  TrackerConfig,
  phoneReturn,
  phoneReturnMessage,
  trackerServerUrl,
} from './mobile-tracker.logic';

/** How long a phone's privacy hours are reused before the attendance settings are read again. */
const WORK_WINDOW_CACHE_MS = 10 * 60_000;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
/** Install ids are kept as an HMAC (keyed by the server secret), never in clear. */
const hashInstallId = (id: string | undefined) => (id && id.length >= 8 ? createHmac('sha256', process.env.JWT_SECRET ?? 'veetrax').update(`tracker-install:${id}`).digest('hex') : null);
/** Sessions are re-checked against the database at most this often (revocation takes effect within it). */
const SESSION_CACHE_MS = 60_000;
const LAST_USED_WRITE_MS = 5 * 60_000;
const DAY_MS = 24 * 3600_000;
/** A phone's health report is written when it changes, else at most this often (it comes with every upload). */
const HEALTH_WRITE_MS = 10 * 60_000;

interface CachedSession {
  sessionId: string;
  deviceId: string;
  uniqueId: string;
  required: boolean;
  /** Set when the number moved to another phone: only for delivering what this phone recorded before that. */
  revokedAt?: number;
  checkedAt: number;
  lastUsedWrite: number;
  /** App version last stored for this session (updated when the phone reports a new one). */
  appVersion?: string | null;
}

const trackerError = (status: number, code: string, message: string) => new HttpException({ statusCode: status, code, message }, status);
const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => HTML_ESCAPES[c]);

/** Phones running the VeeTrax Tracker app: OTP activation, one active phone per number, position upload. */
const NOTICE_CACHE_MS = 60_000;

@Injectable()
export class MobileTrackerService {
  private readonly logger = new Logger(MobileTrackerService.name);
  private readonly sessions = new Map<string, CachedSession>();
  private readonly healthWritten = new Map<string, { key: string; at: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly messages: SystemMessagesService,
    private readonly mailer: MailerService,
    private readonly self: TrackerSelfService,
    private readonly audit: AuditService,
    private readonly alerts: OfflineAlertService,
    @Optional() private readonly attendance?: AttendanceService,
    @Optional() private readonly photos?: ObjectPhotosService,
    @Optional() private readonly requests?: AttendanceRequestsService,
    @Optional() private readonly staffNotices?: StaffNoticesService,
  ) {}

  /** The update prompt: TRACKER_MIN_VERSION (firm) and TRACKER_LATEST_VERSION (gentle), from the server's .env. */
  private appVersions(): TrackerAppVersionInfo {
    const v = (x: string | undefined) => (x && /^\d+(\.\d+){0,3}$/.test(x.trim()) ? x.trim() : null);
    return {
      minVersion: v(process.env.TRACKER_MIN_VERSION),
      latestVersion: v(process.env.TRACKER_LATEST_VERSION),
      url: process.env.TRACKER_UPDATE_URL || 'https://play.google.com/store/apps/details?id=com.sasvata.veetrax.tracker',
    };
  }

  /** Latest attendance notice per phone: uploads come every few seconds, the answer changes far less often. */
  private readonly notices = new Map<string, { at: number; value: PhoneAttention | null }>();

  config(): TrackerConfig {
    return DEFAULT_TRACKER_CONFIG;
  }

  /** Privacy hours per phone: the attendance settings change rarely, uploads come every few seconds. */
  private readonly workWindows = new Map<string, { at: number; value: TrackerConfig }>();

  /**
   * The config for one phone: the defaults plus its privacy hours. workDays is always sent (empty = all the time) so a
   * phone forgets hours the company switched off. A failed lookup falls back to all the time.
   */
  async configFor(deviceId: string, now = Date.now()): Promise<TrackerConfig> {
    const hit = this.workWindows.get(deviceId);
    if (hit && now - hit.at < WORK_WINDOW_CACHE_MS) return hit.value;
    const w = this.attendance ? await this.attendance.phoneWorkWindow(deviceId).catch(() => null) : null;
    const value: TrackerConfig = w ? { ...DEFAULT_TRACKER_CONFIG, workDays: w.days, workStartMin: w.startMin, workEndMin: w.endMin } : { ...DEFAULT_TRACKER_CONFIG, workDays: [] };
    this.workWindows.set(deviceId, { at: now, value });
    if (this.workWindows.size > 20_000) this.workWindows.clear();
    return value;
  }

  /**
   * TRACKER_SERVER_URL: the address phones should use. Tracker app 1.5.0+ checks that its login works there and then
   * switches (older apps ignore it). Set it on the old server when moving to a new one, with the data copied first.
   */
  private server(): { server: { url: string } } | Record<string, never> {
    const url = trackerServerUrl(process.env.TRACKER_SERVER_URL);
    return url ? { server: { url } } : {};
  }

  /**
   * App-store review: TRACKER_REVIEW_MOBILE always gets the fixed TRACKER_REVIEW_CODE (reviewers can't receive our
   * SMS). Only that one number, only when both are configured.
   */
  private reviewCode(uniqueId: string): string | null {
    const mobile = normalizeMobile(process.env.TRACKER_REVIEW_MOBILE ?? '');
    const code = process.env.TRACKER_REVIEW_CODE ?? '';
    return mobile && mobile === uniqueId && /^[0-9]{6}$/.test(code) ? code : null;
  }

  private normalize(mobile: string): string {
    const uniqueId = normalizeMobile(mobile);
    if (!uniqueId) throw trackerError(400, 'BAD_NUMBER', 'Enter a valid mobile number');
    return uniqueId;
  }

  private async deviceByMobile(mobile: string) {
    const device = await this.findDevice(this.normalize(mobile));
    if (!device || !device.companyId) throw trackerError(404, 'NOT_REGISTERED', 'This number is not registered for tracking. Ask your administrator to add it in VeeTrax → Devices.');
    if (!device.isActive) throw trackerError(403, 'INACTIVE', 'Tracking for this number is switched off by your administrator.');
    return device;
  }

  private findDevice(uniqueId: string) {
    return this.prisma.device.findFirst({
      where: { uniqueId, model: { protocol: MOBILE_MODEL_PROTOCOL } },
      select: {
        id: true,
        uniqueId: true,
        isActive: true,
        companyId: true,
        activationEmail: true,
        company: { select: { name: true, accountType: true } },
        licenceSeat: { select: { source: true, expiresAt: true } },
        assignments: { where: { toTime: null }, select: { object: { select: { id: true, name: true, branchId: true, plateNumber: true, speedLimitKph: true } } } },
      },
    });
  }

  async requestCode(
    mobile: string,
    email?: string,
    name?: string,
  ): Promise<{ ok: true; mobile: string; smsSent: boolean; emailSent: boolean; sentTo: string[]; expiresInSec: number; selfService: boolean }> {
    const uniqueId = this.normalize(mobile);
    const existing = await this.findDevice(uniqueId);
    if (!existing || !existing.companyId) return this.requestSelfService(uniqueId, email, name);
    const device = await this.deviceByMobile(mobile);
    // Registered phone: the e-mail / name typed in the app are applied once the code is verified (see applyContact).
    const contact = email?.trim().toLowerCase() || null;
    const recent = await this.prisma.mobileTrackerCode.findMany({
      where: { deviceId: device.id, createdAt: { gt: new Date(Date.now() - DAY_MS) } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (recent[0] && Date.now() - recent[0].createdAt.getTime() < CODE_RESEND_MS) throw trackerError(429, 'TOO_SOON', 'Please wait 30 seconds before asking for a new code.');
    if (recent.length >= CODE_MAX_PER_DAY) throw trackerError(429, 'TOO_MANY', 'Too many codes for this number today. Try again tomorrow or ask your administrator.');
    const review = this.reviewCode(device.uniqueId);
    const code = review ?? String(randomInt(0, 1_000_000)).padStart(6, '0');
    const row = await this.prisma.mobileTrackerCode.create({ data: { deviceId: device.id, code, email: contact, name: name?.trim() || null, expiresAt: new Date(Date.now() + CODE_TTL_MS) } });
    // A phone without any contact yet also gets the code at the typed address.
    if (contact && !device.activationEmail) device.activationEmail = contact;
    // Store review number: fixed code, nothing is sent.
    const [smsSent, emailed] = review ? [true, [] as string[]] : await Promise.all([this.sendOtpSms(device.companyId!, device.uniqueId, code), this.emailCode(device, code)]);
    if (smsSent || emailed.length) await this.prisma.mobileTrackerCode.update({ where: { id: row.id }, data: { smsSent, emailCount: emailed.length } });
    return { ok: true, mobile: device.uniqueId, smsSent, emailSent: emailed.length > 0, sentTo: emailed.map(maskEmail), expiresInSec: CODE_TTL_MS / 1000, selfService: false };
  }

  /**
   * Number not registered by an administrator: OTP by SMS to the phone (and to the e-mail as a fallback). On verify the
   * phone joins the personal / family account of that e-mail or mobile, or a new personal account is created.
   */
  private async requestSelfService(uniqueId: string, email: string | undefined, name: string | undefined) {
    const mail = email?.trim().toLowerCase();
    if (!mail) throw trackerError(400, 'EMAIL_REQUIRED', 'This number is not registered yet. Enter your e-mail address: the phone will be added to your VeeTrax account (or a new one).');
    const owner = await this.self.findOwner(this.prisma, mail, uniqueId);
    const recent = await this.prisma.mobileTrackerCode.findMany({
      where: { deviceId: null, mobile: uniqueId, createdAt: { gt: new Date(Date.now() - DAY_MS) } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (recent[0] && Date.now() - recent[0].createdAt.getTime() < CODE_RESEND_MS) throw trackerError(429, 'TOO_SOON', 'Please wait 30 seconds before asking for a new code.');
    if (recent.length >= CODE_MAX_PER_DAY) throw trackerError(429, 'TOO_MANY', 'Too many codes for this number today. Try again tomorrow.');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const row = await this.prisma.mobileTrackerCode.create({
      data: { mobile: uniqueId, email: mail, name: name?.trim() || null, companyId: owner?.companyId ?? null, code, expiresAt: new Date(Date.now() + CODE_TTL_MS) },
    });
    const minutes = CODE_TTL_MS / 60_000;
    const [smsSent, mailed] = await Promise.all([
      this.sendOtpSms(owner?.companyId ?? null, uniqueId, code),
      this.mailer
        .send({
          to: mail,
          subject: `${code} is your VeeTrax Tracker code for ${formatMobile(uniqueId)}`,
          text: `Your VeeTrax Tracker code for ${formatMobile(uniqueId)} is ${code}. It expires in ${minutes} minutes. Do not share it with anyone.`,
          html: `<p>Your VeeTrax Tracker code for <b>${formatMobile(uniqueId)}</b> is</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>It expires in ${minutes} minutes. Do not share it with anyone.</p>`,
        })
        .then(() => true)
        .catch((e: Error) => (this.logger.warn(`Tracker code email to ${mail} failed: ${e.message}`), false)),
    ]);
    if (smsSent || mailed) await this.prisma.mobileTrackerCode.update({ where: { id: row.id }, data: { smsSent, emailCount: mailed ? 1 : 0 } });
    return { ok: true as const, mobile: uniqueId, smsSent, emailSent: mailed, sentTo: mailed ? [maskEmail(mail)] : [], expiresInSec: CODE_TTL_MS / 1000, selfService: true };
  }

  /** E-mails the code to the device admins and the device's activation e-mail (see codeRecipients). Returns who got it. */
  private async emailCode(device: Awaited<ReturnType<MobileTrackerService['deviceByMobile']>>, code: string): Promise<string[]> {
    const object = device.assignments[0]?.object ?? null;
    const admins = await this.prisma.user.findMany({
      where: {
        companyId: device.companyId!,
        isActive: true,
        isSuperAdmin: false,
        email: { not: null },
        roles: { some: { role: { permissions: { some: { menu: 'devices', actions: { has: 'edit' } } } } } },
      },
      select: { email: true, roles: { select: { role: { select: { dataScope: true } } } }, branches: { select: { branchId: true } }, objects: { select: { objectId: true } } },
    });
    const to = codeRecipients(
      admins.map((a) => ({ email: a.email, scopes: a.roles.map((r) => r.role.dataScope), branchIds: a.branches.map((b) => b.branchId), objectIds: a.objects.map((o) => o.objectId) })),
      object,
      device.activationEmail,
    );
    const minutes = CODE_TTL_MS / 60_000;
    const phone = formatMobile(device.uniqueId);
    const who = object ? `${object.name} (${phone})` : phone;
    const subject = `${code} is the VeeTrax Tracker activation code for ${phone}`;
    const text =
      `Activation code for the VeeTrax Tracker app on ${who}: ${code}\nIt expires in ${minutes} minutes and works once.\n\n` +
      'Enter it in the app on that phone. If nobody is activating this phone right now, ignore this email; the code expires on its own.';
    const html =
      `<p>Activation code for the VeeTrax Tracker app on <b>${escapeHtml(who)}</b>:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p>` +
      `<p>It expires in ${minutes} minutes and works once. Enter it in the app on that phone.</p>` +
      '<p style="color:#666">If nobody is activating this phone right now, ignore this email; the code expires on its own.</p>';
    const sent: string[] = [];
    for (const addr of to) {
      let error: string | null = null;
      let mail: MailResult | null = null;
      try {
        mail = await this.mailer.sendWithResult({ to: addr, subject, text, html });
        sent.push(addr);
      } catch (e) {
        error = (e as Error).message;
        this.logger.warn(`Tracker code email to ${addr} failed: ${error}`);
      }
      await this.messages.log({
        companyId: device.companyId!,
        channel: 'EMAIL',
        recipient: addr,
        templateId: null,
        subject,
        body: text,
        ...(() => {
          const r = outcome({ channel: 'EMAIL', configured: !!this.mailer.provider, error, messageId: mail?.messageId ?? null, devCopy: !!mail?.file });
          return { status: r.status, error: r.error, providerMessageId: r.providerMessageId };
        })(),
        provider: this.mailer.provider ?? 'file',
        secrets: [code],
      });
    }
    return sent;
  }

  /** The code by phone: Arattai (when switched on) and the SYSTEM_OTP SMS at once; true when either was sent. */
  async sendOtpSms(companyId: string | null, uniqueId: string, code: string): Promise<boolean> {
    const [arattai, sms] = await Promise.all([this.messages.sendArattaiOtp(companyId, uniqueId, code, CODE_TTL_MS / 60_000).catch(() => false), this.sendDltSms(companyId, uniqueId, code)]);
    return arattai || sms;
  }

  /** SYSTEM_OTP SMS (the registered DLT template); false when no SMS provider is set up or sending failed. */
  private async sendDltSms(companyId: string | null, uniqueId: string, code: string): Promise<boolean> {
    if (this.messages.sms.name === 'console') return false;
    const company = companyId ? await this.prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }) : null;
    const vars = { code, expires_min: String(CODE_TTL_MS / 60_000), company: company?.name ?? 'VeeTrax' };
    const rendered = await this.messages.render(companyId, 'SYSTEM_OTP', 'SMS', vars);
    const text = rendered?.text ?? `${code} is your VeeTrax Tracker activation code. It expires in ${vars.expires_min} minutes.`;
    const to = `+${uniqueId}`;
    let error: string | null = null;
    let messageId: string | null = null;
    try {
      messageId = (await this.messages.sms.send({ to, text, dltTemplateId: rendered?.dltTemplateId, senderId: rendered?.senderId, variables: rendered?.dltValues })).messageId;
    } catch (e) {
      error = (e as Error).message;
      this.logger.warn(`Tracker code SMS to ${to} failed: ${error}`);
    }
    const result = outcome({ channel: 'SMS', configured: this.messages.sms.configured, error, messageId });
    if (companyId) await this.messages.log({ companyId, channel: 'SMS', recipient: to, templateId: rendered?.templateId ?? null, subject: null, body: text, status: result.status, error: result.error, provider: this.messages.sms.name, providerMessageId: result.providerMessageId, secrets: [code] });
    return !error;
  }

  async verify(body: { mobile: string; code: string; deviceName?: string; appVersion?: string; platform?: string; installId?: string }) {
    const uniqueId = this.normalize(body.mobile);
    const known = await this.findDevice(uniqueId);
    if (!known || !known.companyId) return this.verifySelfService(uniqueId, body);
    const device = await this.deviceByMobile(body.mobile);
    const row = await this.prisma.mobileTrackerCode.findFirst({ where: { deviceId: device.id, consumedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
    if (!row) throw trackerError(401, 'CODE_EXPIRED', 'The code has expired or was not requested. Ask for a new code.');
    if (row.attempts >= CODE_MAX_ATTEMPTS) throw trackerError(401, 'TOO_MANY', 'Too many wrong attempts. Ask for a new code.');
    if (row.code !== (body.code ?? '').trim()) {
      await this.prisma.mobileTrackerCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
      throw trackerError(401, 'WRONG_CODE', 'Wrong code.');
    }
    const { count } = await this.prisma.mobileTrackerCode.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: new Date() } });
    if (!count) throw trackerError(401, 'CODE_EXPIRED', 'The code was already used. Ask for a new code.');
    await this.applyContact(device, row.email, row.name);
    return this.startSession(await this.deviceByMobile(body.mobile), body);
  }

  /**
   * After a verified code on a registered phone: the e-mail typed in the app becomes the device's contact, and for
   * personal / family accounts the typed name renames the tracked person (business vehicles keep the admin's name).
   */
  private async applyContact(device: Awaited<ReturnType<MobileTrackerService['deviceByMobile']>>, email: string | null, name: string | null) {
    if (email && email !== device.activationEmail) await this.prisma.device.update({ where: { id: device.id }, data: { activationEmail: email } });
    const object = device.assignments[0]?.object;
    const personal = device.company?.accountType === 'INDIVIDUAL' || device.company?.accountType === 'FAMILY';
    if (name && object && personal && name !== object.name) await this.prisma.trackedObject.update({ where: { id: object.id }, data: { name } });
  }

  /**
   * Activation screen, after the number is typed: whether it is registered and its e-mail / name. Full details only
   * when this phone (install id) activated that number before; otherwise just a masked e-mail hint, so typing someone
   * else's number reveals nothing useful.
   */
  async lookup(mobile: string, installId?: string): Promise<{ registered: boolean; samePhone: boolean; email: string | null; name: string | null; emailHint: string | null }> {
    const uniqueId = this.normalize(mobile);
    const device = await this.findDevice(uniqueId);
    if (!device || !device.companyId) return { registered: false, samePhone: false, email: null, name: null, emailHint: null };
    let email = device.activationEmail;
    if (!email && device.company?.accountType !== 'BUSINESS') {
      const owner = await this.prisma.user.findFirst({ where: { companyId: device.companyId, isActive: true, email: { not: null } }, orderBy: { createdAt: 'asc' }, select: { email: true } });
      email = owner?.email ?? null;
    }
    const hash = hashInstallId(installId);
    const samePhone = !!hash && (await this.prisma.mobileTrackerSession.count({ where: { deviceId: device.id, installIdHash: hash } })) > 0;
    const name = device.assignments[0]?.object.name ?? null;
    return samePhone
      ? { registered: true, samePhone, email, name, emailHint: null }
      : { registered: true, samePhone, email: null, name: null, emailHint: email ? maskEmail(email) : null };
  }

  /**
   * Reinstall / app data lost on the phone that is still the active one for its number: the same install id gets a new
   * token without a code. Only while that session was never signed out or stopped (revoked) and the device is on.
   */
  async restore(body: { installId: string; deviceName?: string; appVersion?: string; platform?: string }) {
    const hash = hashInstallId(body.installId);
    const row = hash
      ? await this.prisma.mobileTrackerSession.findFirst({ where: { installIdHash: hash, revokedAt: null }, orderBy: { createdAt: 'desc' }, select: { device: { select: { uniqueId: true } } } })
      : null;
    if (!row) throw trackerError(404, 'NOT_FOUND', 'No earlier activation of this phone.');
    const device = await this.deviceByMobile(row.device.uniqueId);
    this.logger.log(`Tracker ${device.uniqueId} restored after reinstall (app ${body.appVersion ?? '?'})`);
    return this.startSession(device, body);
  }

  /** Self-service verify: the code proves the number; the phone joins / creates the personal account, then starts. */
  private async verifySelfService(uniqueId: string, body: { code: string; deviceName?: string; appVersion?: string; platform?: string; installId?: string }) {
    const row = await this.prisma.mobileTrackerCode.findFirst({
      where: { deviceId: null, mobile: uniqueId, purpose: 'ACTIVATE', consumedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!row || !row.email) throw trackerError(401, 'CODE_EXPIRED', 'The code has expired or was not requested. Ask for a new code.');
    if (row.attempts >= CODE_MAX_ATTEMPTS) throw trackerError(401, 'TOO_MANY', 'Too many wrong attempts. Ask for a new code.');
    if (row.code !== (body.code ?? '').trim()) {
      await this.prisma.mobileTrackerCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
      throw trackerError(401, 'WRONG_CODE', 'Wrong code.');
    }
    const email = row.email;
    const provisioned = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.mobileTrackerCode.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: new Date() } });
      if (!count) throw trackerError(401, 'CODE_EXPIRED', 'The code was already used. Ask for a new code.');
      return this.self.provision(tx, { mobile: uniqueId, email, name: row.name });
    });
    this.logger.log(`Self-service tracker ${uniqueId} → company ${provisioned.companyId}${provisioned.newAccount ? ' (new account)' : ''}`);
    const device = await this.deviceByMobile(uniqueId);
    void this.self.notifyStarted(this.prisma, { ...provisioned, mobile: uniqueId, email });
    return this.startSession(device, body);
  }

  private async startSession(device: Awaited<ReturnType<MobileTrackerService['deviceByMobile']>>, body: { deviceName?: string; appVersion?: string; platform?: string; installId?: string }) {
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    const next = { installIdHash: hashInstallId(body.installId), deviceName: body.deviceName?.slice(0, 80) ?? null };
    const previous = await this.prisma.mobileTrackerSession.findFirst({ where: { deviceId: device.id }, orderBy: { createdAt: 'desc' }, select: { installIdHash: true, deviceName: true, revokedAt: true, lastUsedAt: true } });
    // One phone per number: activating here stops every earlier phone.
    await this.prisma.$transaction([
      this.prisma.mobileTrackerSession.updateMany({ where: { deviceId: device.id, revokedAt: null }, data: { revokedAt: now } }),
      this.prisma.mobileTrackerSession.create({
        data: { deviceId: device.id, tokenHash: hashToken(token), deviceName: next.deviceName, appVersion: body.appVersion?.slice(0, 20) ?? null, platform: body.platform?.slice(0, 20) ?? null, installIdHash: next.installIdHash, lastUsedAt: now },
      }),
    ]);
    for (const [k, s] of this.sessions) if (s.deviceId === device.id) this.sessions.delete(k);
    const object = device.assignments[0]?.object;
    if (object && device.companyId && isDifferentPhone(previous, next)) {
      // After the new phone is active; a failed alert must not fail the activation.
      void this.alerts
        .trackerDeviceChanged({ companyId: device.companyId, deviceId: device.id, object, mobile: formatMobile(device.uniqueId), from: previous?.deviceName ?? null, to: next.deviceName }, now.getTime())
        .catch((e: Error) => this.logger.error(`Tracker device changed alert for ${device.id} failed: ${e.message}`));
    } else if (object && device.companyId) {
      void this.alertPhoneReturn({ companyId: device.companyId, deviceId: device.id, object }, device.uniqueId, previous, next, now).catch((e: Error) => this.logger.error(`Tracker reactivated alert for ${device.id} failed: ${e.message}`));
    }
    return { token, ...this.describe(device), config: this.config(), ...this.server() };
  }

  /** The number set up again: on the same phone (reinstalled, signed out or stopped by an administrator) or on a different phone. */
  private async alertPhoneReturn(
    target: { companyId: string; deviceId: string; object: { id: string; name: string; branchId: string | null; plateNumber: string | null; speedLimitKph: number | null } },
    uniqueId: string,
    previous: Parameters<typeof phoneReturn>[0],
    next: { installIdHash: string | null; deviceName: string | null },
    now: Date,
  ): Promise<void> {
    const signedOut = previous?.revokedAt
      ? (await this.prisma.trackerEvent.count({ where: { deviceId: target.deviceId, kind: 'stop', why: 'signed out', at: { gte: previous.revokedAt } } })) > 0
      : false;
    const back = phoneReturn(previous, next, signedOut, now.getTime());
    if (!back) return;
    const mobile = formatMobile(uniqueId);
    await this.alerts.trackerReactivated({ ...target, mobile, how: back.how, message: phoneReturnMessage(mobile, next.deviceName, back.how, back.awayMs, previous?.deviceName ?? null) }, now.getTime());
  }

  /** What the Tracker app shows: who / what is tracked, the account (type, e-mail) and the free-trial end. */
  private describe(device: {
    uniqueId: string;
    activationEmail?: string | null;
    company: { name: string; accountType?: string } | null;
    licenceSeat?: { source: string; expiresAt: Date } | null;
    assignments: { object: { name: string } }[];
  }) {
    return {
      uniqueId: device.uniqueId,
      mobile: formatMobile(device.uniqueId),
      objectName: device.assignments[0]?.object.name ?? null,
      companyName: device.company?.name ?? null,
      accountType: device.company?.accountType ?? null,
      email: device.activationEmail ?? null,
      trialEndsAt: device.licenceSeat?.source === 'TRIAL' ? device.licenceSeat.expiresAt.toISOString() : null,
      licenceEndsAt: device.licenceSeat?.expiresAt.toISOString() ?? null,
    };
  }

  /** The phone's device id from its Bearer token (other modules' Tracker routes, e.g. field jobs). */
  async deviceOf(authorization: string | undefined): Promise<string> {
    return (await this.session(authorization)).deviceId;
  }

  /** Resolves the Bearer token: 401 REVOKED / INVALID, 403 INACTIVE. */
  private async session(authorization: string | undefined, allowRevoked = false): Promise<CachedSession> {
    const token = /^Bearer\s+(\S+)$/i.exec(authorization ?? '')?.[1];
    if (!token) throw trackerError(401, 'INVALID', 'Not activated');
    const key = hashToken(token);
    const cached = this.sessions.get(key);
    if (cached && Date.now() - cached.checkedAt < SESSION_CACHE_MS) return cached;
    const row = await this.prisma.mobileTrackerSession.findUnique({ where: { tokenHash: key }, select: { id: true, revokedAt: true, deviceId: true, appVersion: true, device: { select: { uniqueId: true, isActive: true, companyId: true, trackingRequired: true, company: { select: { status: true } }, assignments: { where: { toTime: null }, select: { object: { select: { isActive: true } } } } } } } });
    if (!row) throw trackerError(401, 'INVALID', 'Please activate again');
    // The same test as the processor's (device-cache): it would discard what we accept, and the phone would delete it.
    const blocked = !row.device.isActive || !row.device.companyId || row.device.company?.status !== 'ACTIVE' || row.device.assignments[0]?.object.isActive === false;
    if (row.revokedAt) {
      this.sessions.delete(key);
      if (allowRevoked && blocked) throw trackerError(403, 'INACTIVE', 'Tracking switched off by your administrator');
      if (allowRevoked) return { sessionId: row.id, deviceId: row.deviceId, uniqueId: row.device.uniqueId, required: false, revokedAt: row.revokedAt.getTime(), checkedAt: 0, lastUsedWrite: Date.now() };
      throw trackerError(401, 'REVOKED', 'Tracking moved to another phone with the same number');
    }
    if (blocked) throw trackerError(403, 'INACTIVE', 'Tracking switched off by your administrator');
    const next: CachedSession = { sessionId: row.id, deviceId: row.deviceId, uniqueId: row.device.uniqueId, required: row.device.trackingRequired, checkedAt: Date.now(), lastUsedWrite: cached?.lastUsedWrite ?? 0, appVersion: row.appVersion };
    this.sessions.set(key, next);
    return next;
  }

/** The app's "Sign out / deactivate": ends this phone's session (a reinstall then needs a new code). */
  async signOut(authorization: string | undefined): Promise<{ ok: true }> {
    const s = await this.session(authorization).catch(() => null);
    if (s) {
      await this.prisma.mobileTrackerSession.updateMany({ where: { id: s.sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
      for (const [k, c] of this.sessions) if (c.sessionId === s.sessionId) this.sessions.delete(k);
      await this.recordSignOut(s).catch((e: Error) => this.logger.error(`Sign-out of tracker ${s.deviceId} not recorded: ${e.message}`));
    }
    return { ok: true };
  }

  /** Signing out wipes the phone's event list, so the server records this stop itself. It never fails the sign-out. */
  private async recordSignOut(s: CachedSession): Promise<void> {
    const at = new Date();
    await this.prisma.trackerEvent.createMany({ data: [{ deviceId: s.deviceId, kind: 'stop', at, why: 'signed out' }], skipDuplicates: true });
    const target = await this.alertTarget(s.deviceId);
    if (target) await this.alerts.trackerSwitched({ ...target, mobile: formatMobile(s.uniqueId), on: false, why: 'signed out of the tracker app' }, at.getTime());
  }

  /** The phone's app version (header or health report) when it differs from the stored one: an in-place update. */
  private async noteVersion(s: CachedSession, raw: unknown): Promise<void> {
    const v = typeof raw === 'string' ? raw.trim().slice(0, 20) : '';
    if (!v || !/^[0-9A-Za-z.+-]+$/.test(v) || v === s.appVersion || s.revokedAt) return;
    s.appVersion = v;
    await this.prisma.mobileTrackerSession.update({ where: { id: s.sessionId }, data: { appVersion: v } }).catch(() => undefined);
  }

  async me(authorization: string | undefined, appVersion?: string) {
    const s = await this.session(authorization);
    await this.noteVersion(s, appVersion);
    const device = await this.prisma.device.findUniqueOrThrow({
      where: { id: s.deviceId },
      select: {
        uniqueId: true,
        activationEmail: true,
        company: { select: { id: true, name: true, accountType: true, settings: true, isPlatform: true } },
        licenceSeat: { select: { source: true, expiresAt: true } },
        assignments: { where: { toTime: null }, select: { object: { select: { name: true } } } },
      },
    });
    // v1.18: the account's photo switches (the app hides Profile photo / Photo notes while off; read again on resume).
    const photoFeatures = device.company ? await trackerPhotoFeatures(this.prisma, device.company, device.uniqueId) : { personPhotos: false, photoNotes: false, canEdit: false };
    // Field-work add-ons (visit log, safe check-in) the phone shows; older apps ignore the list.
    const features = device.company ? companyFeatures(device.company) : [];
    return { ...this.describe(device), photoFeatures, features, app: this.appVersions(), config: await this.configFor(s.deviceId), required: s.required, ...this.server() };
  }

  /** Validates the points and adds them to the positions stream (the gateway's path into the processor). */
  async upload(authorization: string | undefined, points: unknown[], health?: unknown): Promise<{ ok: true; accepted: number; config: TrackerConfig; required: boolean; revoked?: true; server?: { url: string } }> {
    // App 1.3.4+ says it can deliver its queue after the number moved to another phone (older apps get the 401 and stop).
    const canDrain = (health as { drain?: unknown } | null | undefined)?.drain === true;
    const s = await this.session(authorization, canDrain);
    await this.noteVersion(s, (health as { app?: unknown } | null | undefined)?.app);
    const now = Date.now();
    // An old phone's report must not overwrite the new phone's.
    if (s.revokedAt === undefined) {
      this.saveHealth(s.deviceId, sanitizeTrackerHealth(health), now);
      this.saveEvents(s, sanitizeTrackerEvents(health), now);
    }
    const config = await this.configFor(s.deviceId, now);
    const parsed: NonNullable<ReturnType<typeof parsePoint>>[] = [];
    const rejected: { raw: unknown; reason: string }[] = [];
    for (const raw of points.slice(0, MAX_POINTS_PER_CALL)) {
      const p = parsePoint(raw, now);
      if (!p) rejected.push({ raw, reason: rejectReason(raw, now) });
      else if (s.revokedAt !== undefined && p.t > s.revokedAt) rejected.push({ raw, reason: 'after moving to another phone' });
      else parsed.push(p);
    }
    parsed.sort((a, b) => a.t - b.t);
    if (parsed.length) {
      const pipeline = this.redis.client.pipeline();
      const maxLen = positionsStreamMaxLen();
      const spikes = roughSpikes(parsed);
      parsed.forEach((p, i) => pipeline.xadd(RedisKeys.positionsStream, 'MAXLEN', '~', maxLen, '*', 'data', JSON.stringify(toNormalized(p, s.uniqueId, now, config, spikes.has(i))), 'remote', 'tracker-app'));
      // The phone deletes what we confirm, so a failed write must not be confirmed.
      const results = await pipeline.exec();
      if (!results || results.some(([error]) => error)) throw new ServiceUnavailableException('Positions could not be saved, try again.');
    }
    await this.saveRejected(s, rejected, now);
    if (s.revokedAt !== undefined) return { ok: true, accepted: parsed.length, config, required: false, revoked: true };
    if (now - s.lastUsedWrite > LAST_USED_WRITE_MS) {
      s.lastUsedWrite = now;
      await this.prisma.mobileTrackerSession.update({ where: { id: s.sessionId }, data: { lastUsedAt: new Date(now) } }).catch(() => undefined);
    }
    const attention = await this.noticeFor(s.deviceId, now);
    return { ok: true, accepted: parsed.length, config, required: s.required, ...(attention ? { attention } : {}), ...this.server() };
  }

  /** Never fails an upload: the phone has its points to deliver. */
  private async noticeFor(deviceId: string, now: number): Promise<PhoneAttention | null> {
    const hit = this.notices.get(deviceId);
    if (hit && now - hit.at < NOTICE_CACHE_MS) return hit.value;
    const value =
      (await this.attendance?.phoneNotice(deviceId).catch(() => null)) ??
      (await this.jobNotice(deviceId, now).catch(() => null)) ??
      (await this.staffNotices?.phoneAttention(deviceId).catch(() => null)) ??
      null;
    this.notices.set(deviceId, { at: now, value });
    return value;
  }

  /**
   * New or cancelled jobs for today / tomorrow not yet told to this phone: one notification through the upload reply
   * (the Tracker's own channel, no Firebase / Google push). Each job is told once per status.
   */
  async jobNotice(deviceId: string, now = Date.now()): Promise<PhoneAttention | null> {
    const a = await this.prisma.deviceAssignment.findFirst({ where: { deviceId, toTime: null }, select: { objectId: true, object: { select: { companyId: true } } } });
    if (!a) return null;
    const today = localDayKey(now, this.attendance ? await this.attendance.timezone(a.object.companyId) : 'Asia/Kolkata');
    const jobs = await this.prisma.fieldJob.findMany({
      where: {
        assigneeId: a.objectId,
        status: { in: ['ASSIGNED', 'CANCELLED'] },
        day: { gte: today, lte: addDays(today, 1) },
        NOT: { createdByObjectId: a.objectId, status: 'ASSIGNED' },
      },
      select: { id: true, title: true, status: true, day: true, windowFrom: true, phoneToldStatus: true, customer: { select: { name: true } } },
      orderBy: [{ day: 'asc' }, { windowFrom: 'asc' }],
      take: 50,
    });
    const fresh = jobs.filter((j) => j.phoneToldStatus !== j.status);
    if (!fresh.length) return null;
    await this.prisma.$transaction(fresh.map((j) => this.prisma.fieldJob.update({ where: { id: j.id }, data: { phoneToldStatus: j.status } })));
    const added = fresh.filter((j) => j.status === 'ASSIGNED');
    const cancelled = fresh.filter((j) => j.status === 'CANCELLED');
    const name = (j: (typeof fresh)[number]) => j.customer?.name ?? j.title;
    const when = (j: (typeof fresh)[number]) => `${j.day === today ? 'today' : 'tomorrow'}${j.windowFrom !== null ? ` ${String(Math.floor(j.windowFrom / 60)).padStart(2, '0')}:${String(j.windowFrom % 60).padStart(2, '0')}` : ''}`;
    const id = `job:${fresh.map((j) => `${j.id.slice(0, 8)}${j.status[0]}`).join('')}`.slice(0, 120);
    if (added.length === 1 && !cancelled.length) return { id, title: `New job: ${name(added[0])}`, text: `${added[0].title}, ${when(added[0])}. Open VeeTrax Tracker → Jobs.` };
    if (cancelled.length === 1 && !added.length) return { id, title: `Job cancelled: ${name(cancelled[0])}`, text: `${cancelled[0].title}, ${when(cancelled[0])} is cancelled.` };
    const parts = [added.length ? `${added.length} new job${added.length === 1 ? '' : 's'}` : '', cancelled.length ? `${cancelled.length} cancelled` : ''].filter(Boolean).join(', ');
    return { id, title: `Jobs changed: ${parts}`, text: 'Open VeeTrax Tracker → Jobs to see them.' };
  }

  // ───────────── profile photo of the phone's own person ─────────────

  private requirePhotos(): ObjectPhotosService {
    if (!this.photos) throw new NotFoundException('Profile photos are not available');
    return this.photos;
  }

  async photoState(authorization: string | undefined): Promise<ObjectPhotoState> {
    const s = await this.session(authorization);
    return this.requirePhotos().trackerState(s.deviceId);
  }

  async photoFile(authorization: string | undefined, size: ObjectPhotoSize): Promise<StreamableFile> {
    const s = await this.session(authorization);
    return this.requirePhotos().trackerFile(s.deviceId, size);
  }

  async photoUpload(authorization: string | undefined, file: UploadedPhoto | undefined): Promise<ObjectPhotoState> {
    const s = await this.session(authorization);
    return this.requirePhotos().trackerUpload(s.deviceId, file);
  }

  async photoRemove(authorization: string | undefined): Promise<ObjectPhotoState> {
    const s = await this.session(authorization);
    return this.requirePhotos().trackerRemove(s.deviceId);
  }

  /** The phone behind a tracker token (feature switches): its device and number. */
  async phoneSession(authorization: string | undefined): Promise<{ deviceId: string; uniqueId: string }> {
    const s = await this.session(authorization);
    return { deviceId: s.deviceId, uniqueId: s.uniqueId };
  }

  /** After the phone deleted its account: drop its cached sessions so a late upload is refused at once. */
  forgetDevice(deviceId: string): void {
    for (const [k, c] of this.sessions) if (c.deviceId === deviceId) this.sessions.delete(k);
  }

  // ───────────── photo notes of the phone's person ─────────────

  /** The company and person (current assignment) behind the phone's token, for photo notes; 400 when none is assigned. */
  async phoneOwner(authorization: string | undefined): Promise<{ companyId: string; objectId: string }> {
    const s = await this.session(authorization);
    const d = await this.prisma.device.findUnique({ where: { id: s.deviceId }, select: { companyId: true, assignments: { where: { toTime: null }, select: { objectId: true } } } });
    const objectId = d?.assignments[0]?.objectId;
    if (!d?.companyId || !objectId) throw new BadRequestException('This phone is not assigned to a person yet. Ask your administrator.');
    return { companyId: d.companyId, objectId };
  }

  // ───────────── attendance on the phone ─────────────

  private requireAttendance(): AttendanceService {
    if (!this.attendance) throw new NotFoundException('Attendance is not available');
    return this.attendance;
  }

  async attendanceStatus(authorization: string | undefined): Promise<PhoneAttendanceDto> {
    const s = await this.session(authorization);
    return this.requireAttendance().phoneStatus(s.deviceId);
  }

  // ───────────── field work: visit log, safe check-in ─────────────

  /** The person behind the phone with its company's time zone and add-ons; null when the phone tracks no one. */
  private async fieldOwner(deviceId: string) {
    const d = await this.prisma.device.findUnique({
      where: { id: deviceId },
      select: { companyId: true, company: { select: { settings: true, isPlatform: true, timezone: true } }, assignments: { where: { toTime: null }, select: { objectId: true } } },
    });
    const objectId = d?.assignments[0]?.objectId;
    if (!d?.companyId || !d.company || !objectId) return null;
    return { companyId: d.companyId, objectId, tz: d.company.timezone, features: companyFeatures(d.company) };
  }

  async visits(authorization: string | undefined, dayParam?: string): Promise<PhoneVisitsDto> {
    const s = await this.session(authorization);
    const o = await this.fieldOwner(s.deviceId);
    const today = localDayKey(Date.now(), o?.tz ?? 'Asia/Kolkata');
    // Today or the day before only: the employee fills in their own recent visits.
    const day = dayParam && isDayKey(dayParam) && (dayParam === today || dayParam === addDays(today, -1)) ? dayParam : today;
    if (!o || !o.features.includes('visitLog')) return { enabled: false, day, visits: [] };
    const from = new Date(localMidnight(day, o.tz));
    const to = new Date(localMidnight(addDays(day, 1), o.tz));
    const [stops, notes] = await Promise.all([
      this.prisma.stop.findMany({ where: { objectId: o.objectId, startTime: { gte: from, lt: to }, durationSec: { gte: VISIT_MIN_SEC } }, orderBy: { startTime: 'desc' }, select: { startTime: true, endTime: true, durationSec: true, lat: true, lng: true, address: true } }),
      this.prisma.visitNote.findMany({ where: { objectId: o.objectId, startTime: { gte: from, lt: to } }, select: { startTime: true, outcome: true, note: true } }),
    ]);
    const noteOf = new Map(notes.map((n) => [n.startTime.getTime(), n]));
    return {
      enabled: true,
      day,
      visits: stops.map((st) => {
        const n = noteOf.get(st.startTime.getTime());
        return { startTime: st.startTime.toISOString(), endTime: st.endTime.toISOString(), durationMin: Math.round(st.durationSec / 60), address: st.address, lat: st.lat, lng: st.lng, outcome: (n?.outcome as VisitOutcome | undefined) ?? null, note: n?.note ?? null };
      }),
    };
  }

  async saveVisit(authorization: string | undefined, b: { startTime: string; outcome: VisitOutcome; note?: string }): Promise<PhoneVisitsDto> {
    const s = await this.session(authorization);
    const o = await this.fieldOwner(s.deviceId);
    if (!o || !o.features.includes('visitLog')) throw new ForbiddenException('The visit log is not switched on for your company');
    const startTime = new Date(b.startTime);
    const stop = await this.prisma.stop.findUnique({ where: { objectId_startTime: { objectId: o.objectId, startTime } }, select: { startTime: true } });
    if (!stop) throw new BadRequestException('This visit is no longer listed');
    const note = b.note?.trim() || null;
    await this.prisma.visitNote.upsert({
      where: { objectId_startTime: { objectId: o.objectId, startTime } },
      create: { objectId: o.objectId, startTime, companyId: o.companyId, outcome: b.outcome, note },
      update: { outcome: b.outcome, note },
    });
    return this.visits(authorization, localDayKey(startTime.getTime(), o.tz));
  }

  async safeCheckin(authorization: string | undefined, kind: SafeCheckinKind): Promise<{ ok: true }> {
    const s = await this.session(authorization);
    const o = await this.fieldOwner(s.deviceId);
    if (!o || !o.features.includes('safeCheckin')) throw new ForbiddenException('Safe check-in is not switched on for this account');
    const target = await this.alertTarget(s.deviceId);
    if (!target) throw new BadRequestException('This phone is not assigned to a person yet.');
    await this.alerts.safeCheckin({ ...target, mobile: formatMobile(s.uniqueId) }, kind, Date.now());
    return { ok: true };
  }

  private requireRequests(): AttendanceRequestsService {
    if (!this.requests) throw new NotFoundException('Requests are not available');
    return this.requests;
  }

  async attendanceRequests(authorization: string | undefined): Promise<PhoneRequestsDto> {
    const s = await this.session(authorization);
    return this.requireRequests().phoneList(s.deviceId);
  }

  async attendanceRequest(authorization: string | undefined, body: RequestBody): Promise<PhoneRequestsDto> {
    const s = await this.session(authorization);
    return this.requireRequests().phoneCreate(s.deviceId, body);
  }

  async attendanceRequestCancel(authorization: string | undefined, id: string): Promise<PhoneRequestsDto> {
    const s = await this.session(authorization);
    return this.requireRequests().phoneCancel(s.deviceId, id);
  }

  async attendancePunch(authorization: string | undefined, b: PhonePunchInput): Promise<PhoneAttendanceDto> {
    const s = await this.session(authorization);
    this.notices.delete(s.deviceId);
    // Field force tracks only while checked in: the next upload must get the new tracking window.
    this.workWindows.delete(s.deviceId);
    return this.requireAttendance().phonePunch(s.deviceId, b);
  }

  async attendanceHolidays(authorization: string | undefined): Promise<PhoneHolidaysDto> {
    const s = await this.session(authorization);
    return this.requireAttendance().phoneHolidays(s.deviceId);
  }

  /** A one-time link (10 minutes) to the month as a PDF, opened in the phone's browser. Path only: the app adds its server. */
  async attendanceMonthPdfLink(authorization: string | undefined, month?: string): Promise<{ path: string }> {
    const s = await this.session(authorization);
    const m = await this.requireAttendance().phoneMonth(s.deviceId, month);
    if (!m.enabled) throw new NotFoundException('Attendance is not on for this phone');
    const token = randomBytes(24).toString('base64url');
    await this.redis.client.set(`tracker:month-pdf:${token}`, JSON.stringify({ deviceId: s.deviceId, month: m.month }), 'EX', 600);
    return { path: `/api/tracker/v1/attendance/month.pdf?t=${token}` };
  }

  async attendanceMonthPdf(token: string): Promise<{ file: Buffer; name: string }> {
    const raw = token && /^[A-Za-z0-9_-]{20,64}$/.test(token) ? await this.redis.client.getdel(`tracker:month-pdf:${token}`) : null;
    if (!raw) throw new NotFoundException('This link has expired. Download it again from the app.');
    const { deviceId, month } = JSON.parse(raw) as { deviceId: string; month: string };
    const m = await this.requireAttendance().phoneMonth(deviceId, month);
    const who = await this.prisma.deviceAssignment.findFirst({ where: { deviceId, toTime: null }, select: { object: { select: { name: true, company: { select: { name: true } } } } } });
    const file = await renderMonthPdf(m, who?.object.name ?? '', who?.object.company?.name ?? '');
    return { file, name: `attendance-${m.month}.pdf` };
  }

  async staffNoticeList(authorization: string | undefined): Promise<{ notices: PhoneNoticeDto[] }> {
    const s = await this.session(authorization);
    return this.staffNotices ? this.staffNotices.phoneList(s.deviceId) : { notices: [] };
  }

  async staffNoticeSeen(authorization: string | undefined, id: string): Promise<{ ok: true }> {
    const s = await this.session(authorization);
    if (!this.staffNotices) throw new NotFoundException('Notice not found');
    await this.staffNotices.phoneSeen(s.deviceId, id);
    return { ok: true };
  }

  async staffNoticeAck(authorization: string | undefined, id: string): Promise<{ ok: true }> {
    const s = await this.session(authorization);
    if (!this.staffNotices) throw new NotFoundException('Notice not found');
    await this.staffNotices.phoneAck(s.deviceId, id);
    return { ok: true };
  }

  async attendanceMonth(authorization: string | undefined, month?: string): Promise<PhoneAttendanceMonthDto> {
    const s = await this.session(authorization);
    return this.requireAttendance().phoneMonth(s.deviceId, month);
  }

  async attendanceAnswer(authorization: string | undefined, b: { leftAt: string; kind: 'OFFICIAL' | 'PERSONAL'; note?: string }): Promise<PhoneAttendanceDto> {
    const s = await this.session(authorization);
    this.notices.delete(s.deviceId);
    return this.requireAttendance().phoneAnswer(s.deviceId, b);
  }

  async attendanceSelfie(authorization: string | undefined, file: { buffer: Buffer; mimetype?: string } | undefined): Promise<PhoneAttendanceDto> {
    const s = await this.session(authorization);
    this.notices.delete(s.deviceId);
    return this.requireAttendance().phoneSelfie(s.deviceId, file);
  }

  async attendanceVideo(authorization: string | undefined, file: { buffer: Buffer; mimetype?: string } | undefined): Promise<PhoneAttendanceDto> {
    const s = await this.session(authorization);
    this.notices.delete(s.deviceId);
    return this.requireAttendance().phoneVideo(s.deviceId, file);
  }

  /** Points we refuse are kept for inspection (raw packets, protocol mobile-rejected) and explained in the phone's history. */
  private async saveRejected(s: CachedSession, rejected: { raw: unknown; reason: string }[], now: number): Promise<void> {
    if (!rejected.length) return;
    const at = new Date(now);
    const why = `server rejected ${rejected.length}: ${summarizeRejected(rejected.map((r) => r.reason))}`.slice(0, 80);
    this.logger.warn(`Tracker ${s.uniqueId}: ${why}`);
    await Promise.all([
      this.prisma.rawPacket.createMany({ data: rejected.map((r) => ({ uniqueId: s.uniqueId, protocol: 'mobile-rejected', receivedAt: at, hex: JSON.stringify({ reason: r.reason, point: r.raw }).slice(0, 2000) })) }),
      this.prisma.trackerEvent.createMany({ data: [{ deviceId: s.deviceId, kind: 'discard', at, why }], skipDuplicates: true }),
    ]).catch((e: Error) => this.logger.warn(`Rejected points of ${s.uniqueId} not saved: ${e.message}`));
  }

  /** The phone re-sends events until an upload succeeds, so repeats are expected and ignored. */
  private saveEvents(s: CachedSession, events: { kind: TrackerEventKind; at: number; why: string }[], now: number): void {
    if (!events.length) return;
    const { deviceId } = s;
    this.prisma.trackerEvent
      // Only the rows really added come back, so a re-sent event never raises its alert twice.
      .createManyAndReturn({ data: events.map((e) => ({ deviceId, kind: e.kind, at: new Date(e.at), why: e.why })), skipDuplicates: true, select: { kind: true, at: true, why: true } })
      .then((added) => this.alertOnOff(s, added, now))
      .catch((e: Error) => this.logger.warn(`Tracker events for ${deviceId} not saved: ${e.message}`));
  }

  /** Tracking switched off / on at the phone: alerts for the company, with the reason the phone gave. */
  private async alertOnOff(s: CachedSession, added: { kind: string; at: Date; why: string }[], now: number): Promise<void> {
    const events = added.filter((e) => e.kind === 'start' || e.kind === 'stop').sort((a, b) => a.at.getTime() - b.at.getTime());
    if (!events.length) return;
    const before = await this.prisma.trackerEvent.findFirst({
      where: { deviceId: s.deviceId, kind: { in: ['start', 'stop'] }, at: { lt: events[0].at } },
      orderBy: { at: 'desc' },
      select: { kind: true, why: true },
    });
    const changes = trackerOnOffChanges(before, events);
    if (!changes.length) return;
    const target = await this.alertTarget(s.deviceId);
    if (!target) return;
    const mobile = formatMobile(s.uniqueId);
    // The phone's clock is only trusted up to now: an alert from the future would sort above everything.
    for (const e of changes) await this.alerts.trackerSwitched({ ...target, mobile, on: e.kind === 'start', why: e.why === 'app' ? 'from the tracker app' : e.why }, Math.min(e.at.getTime(), now));
  }

  /** The company and vehicle an alert about this phone belongs to; null when it isn't assigned to one. */
  private async alertTarget(deviceId: string) {
    const d = await this.prisma.device.findUnique({
      where: { id: deviceId },
      select: { companyId: true, assignments: { where: { toTime: null }, select: { object: { select: { id: true, name: true, branchId: true, plateNumber: true, speedLimitKph: true } } } } },
    });
    const object = d?.assignments[0]?.object;
    return d?.companyId && object ? { companyId: d.companyId, deviceId, object } : null;
  }

  /** Keeps the latest health report on the device: on change (ignoring counters), else every HEALTH_WRITE_MS. */
  private saveHealth(deviceId: string, health: TrackerHealth | null, now: number): void {
    if (!health) return;
    const { failures: _f, mode: _m, queue: _q, lastFixAt: _l, ...stable } = health;
    const key = JSON.stringify(stable);
    const last = this.healthWritten.get(deviceId);
    if (last && last.key === key && now - last.at < HEALTH_WRITE_MS) return;
    this.healthWritten.set(deviceId, { key, at: now });
    this.prisma.device
      .update({ where: { id: deviceId }, data: { trackerHealth: health as object, trackerHealthAt: new Date(now) } })
      .catch((e: Error) => this.logger.warn(`Tracker health for ${deviceId} not saved: ${e.message}`));
  }

  // ───────────── admin (Devices page) ─────────────

  private async ownDevice(ctx: AuthContext, deviceId: string) {
    const d = await this.prisma.device.findFirst({
      where: ctx.isSuperAdmin ? { id: deviceId } : { AND: [deviceScopeWhere(ctx), { id: deviceId }] },
      select: { id: true, companyId: true, uniqueId: true, activationEmail: true, trackingRequired: true, trackerHealth: true, trackerHealthAt: true, company: { select: { accountType: true } }, model: { select: { protocol: true } } },
    });
    if (!d) throw new NotFoundException('Device not found');
    if (d.model.protocol !== MOBILE_MODEL_PROTOCOL) throw new ForbiddenException('Not a mobile tracker');
    return d;
  }

  /** Active phone, pending activation code (to read out when SMS isn't set up) and earlier phones. */
  async adminStatus(ctx: AuthContext, deviceId: string): Promise<MobileTrackerStatusDto> {
    const d = await this.ownDevice(ctx, deviceId);
    const [sessions, code, events] = await Promise.all([
      this.prisma.mobileTrackerSession.findMany({ where: { deviceId: d.id }, orderBy: { createdAt: 'desc' }, take: 5 }),
      this.prisma.mobileTrackerCode.findFirst({ where: { deviceId: d.id, consumedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } }),
      this.prisma.trackerEvent.findMany({ where: { deviceId: d.id }, orderBy: { at: 'desc' }, take: 30 }),
    ]);
    return {
      mobile: formatMobile(d.uniqueId),
      events: events.map((e) => ({ kind: e.kind as TrackerEventKind, at: e.at.toISOString(), why: e.why })),
      pendingCode: code ? { code: code.code, expiresAt: code.expiresAt.toISOString(), smsSent: code.smsSent, emailCount: code.emailCount } : null,
      activationEmail: d.activationEmail,
      trackingRequired: d.trackingRequired,
      canRequireTracking: d.company?.accountType === 'BUSINESS',
      health: sanitizeTrackerHealth(d.trackerHealth),
      healthAt: d.trackerHealthAt?.toISOString() ?? null,
      sessions: sessions.map((x) => ({
        id: x.id,
        deviceName: x.deviceName,
        appVersion: x.appVersion,
        platform: x.platform,
        createdAt: x.createdAt.toISOString(),
        lastUsedAt: x.lastUsedAt?.toISOString() ?? null,
        active: x.revokedAt === null,
      })),
    };
  }

  /**
   * Company phones only: tracking stays on whatever happens on the phone. People's own phones on personal and family
   * accounts always keep their Stop button.
   */
  async adminSetRequired(ctx: AuthContext, deviceId: string, required: boolean) {
    const d = await this.ownDevice(ctx, deviceId);
    if (d.company?.accountType !== 'BUSINESS') throw new ForbiddenException('Tracking can only be required on company phones.');
    await this.prisma.device.update({ where: { id: d.id }, data: { trackingRequired: required } });
    for (const [k, c] of this.sessions) if (c.deviceId === d.id) this.sessions.delete(k);
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'Device', entityId: d.id, before: { trackingRequired: d.trackingRequired }, after: { trackingRequired: required } });
    return this.adminStatus(ctx, deviceId);
  }

  /** Sets (or clears) the extra address that receives the activation code. */
  async adminSetActivationEmail(ctx: AuthContext, deviceId: string, email: string | null) {
    const d = await this.ownDevice(ctx, deviceId);
    await this.prisma.device.update({ where: { id: d.id }, data: { activationEmail: email } });
    return this.adminStatus(ctx, deviceId);
  }

  /** Stops the current phone (it must activate again). */
  async adminRevoke(ctx: AuthContext, deviceId: string) {
    const d = await this.ownDevice(ctx, deviceId);
    await this.prisma.mobileTrackerSession.updateMany({ where: { deviceId: d.id, revokedAt: null }, data: { revokedAt: new Date() } });
    for (const [k, s] of this.sessions) if (s.deviceId === d.id) this.sessions.delete(k);
    return this.adminStatus(ctx, deviceId);
  }
}

