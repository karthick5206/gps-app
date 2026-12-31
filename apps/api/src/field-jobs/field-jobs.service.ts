import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Optional, StreamableFile } from '@nestjs/common';
import { Prisma, type FieldJob, type FieldJobType } from '@prisma/client';
import {
  checkJobFields,
  cleanJobAnswers,
  DEFAULT_JOB_SETTINGS,
  FAIL_REASONS_MAX,
  failReasonsOf,
  type JobsNeedActionDto,
  JOB_ACTIVE,
  JOB_CLOSED,
  JOB_NOTE_MAX,
  JOB_PHOTOS_MAX,
  JOB_RADIUS_DEFAULT_M,
  JOB_RADIUS_MAX_M,
  JOB_RADIUS_MIN_M,
  JOB_STATUSES,
  JOB_PLAN_AHEAD_DAYS,
  JOB_PLAN_EVERY,
  JOB_TOO_FAST_SEC,
  planOccurrence,
  orderStops,
  COLLECT_METHODS,
  JOB_ORDER_MAX_ITEMS,
  type CollectMethod,
  type JobOrderItem,
  type JobPlanDto,
  type JobPlanEvery,
  jobDistanceM,
  jobNumber,
  jobPlaceRadiusM,
  missingProof,
  type JobCustomerDto,
  type JobDetailDto,
  type JobDto,
  type JobEventDto,
  type JobFieldDef,
  type JobListDto,
  type JobNotifyRules,
  type JobPhotoDto,
  type JobPriority,
  type JobProofRules,
  type JobSettingsDto,
  type JobStaffDto,
  type JobStatus,
  type JobTypeDto,
  type PhoneJobHistoryDto,
  type PhoneJobsDto,
  type CashDayDto,
  type RoutesTodayDto,
  UPI_ID_RE,
  upiLink,
} from '@veetracer/shared';
import QRCode from 'qrcode';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { objectScopeWhere } from '../access/access-rules';
import { AuthContext } from '../access/auth-context';
import { AttendanceService } from '../attendance/attendance.service';
import { AuditService } from '../audit/audit.service';
import { MailerService } from '../auth/mailer.service';
import { companyFeatures } from '../common/company-features';
import { APP_ROOT, loadEnv } from '../config/env';
import { LiveStateService } from '../live/live-state.service';
import { TrackerPushService } from '../notifier/tracker-push.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { addDays, isDayKey, localDayKey, localDayRange, zonedTimeToUtc } from '../summarizer/tz';
import { SystemMessagesService } from '../templates/system-messages.service';
import { renderJobReport, type ReportImage } from './job-report-pdf';
import { canMove, customerText, fieldsOf, isLate, notifyOf, proofOf, STAMP, statusLabel } from './field-jobs.logic';

/** Under the API's var/ (in the nightly backup): var/field-jobs/<companyId>/<jobId>/<photoId>[-t].jpg */
export const FIELD_JOBS_DIR = join(APP_ROOT, 'var', 'field-jobs');
const OTP_TTL_MS = 30 * 60_000;
const OTP_MAX_TRIES = 5;
const ARRIVE_EVERY_MS = 60_000;
/** Recurring jobs are checked every hour. */
const PLAN_EVERY_MS = 60 * 60_000;
/** A live position older than this is not used for arrival. */
const ARRIVE_FIX_MAX_AGE_MS = 10 * 60_000;
const TRACK_LINK_HOURS = 4;
const hashOtp = (jobId: string, code: string) => createHash('sha256').update(`${jobId}:${code}`).digest('hex');
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

type JobRow = FieldJob & { type: FieldJobType; customer: { name: string } | null; _count?: { photos: number } };

export interface JobBody {
  typeId: string;
  title: string;
  description?: string | null;
  priority?: JobPriority;
  customerId?: string | null;
  contactName?: string | null;
  contactMobile?: string | null;
  contactEmail?: string | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  radiusM?: number | null;
  day: string;
  windowFrom?: number | null;
  windowTo?: number | null;
  assigneeId?: string | null;
  branchId?: string | null;
}

export interface JobTypeBody {
  name: string;
  color?: string;
  durationMin?: number;
  proof?: Partial<JobProofRules>;
  fields?: JobFieldDef[];
  notify?: Partial<JobNotifyRules>;
  isActive?: boolean;
  sortOrder?: number;
}

export interface CustomerBody {
  name: string;
  contactName?: string | null;
  mobile?: string | null;
  email?: string | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  radiusM?: number | null;
  branchId?: string | null;
  notes?: string | null;
  isActive?: boolean;
}

export interface JobListQuery {
  from?: string;
  to?: string;
  status?: string;
  assigneeId?: string;
  customerId?: string;
  typeId?: string;
  q?: string;
  page?: number;
  pageSize?: number;
}

interface Phone {
  companyId: string;
  companyName: string;
  objectId: string;
  name: string;
  branchId: string | null;
  deviceId: string;
  tz: string;
  day: string;
  now: number;
  settings: JobSettingsDto;
}

const cleanMobile = (raw?: string | null): string | null => {
  const d = (raw ?? '').replace(/\D/g, '');
  if (!d) return null;
  const ten = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : d;
  if (!/^[6-9]\d{9}$/.test(ten)) throw new BadRequestException('Enter a valid 10-digit mobile number');
  return `+91${ten}`;
};
const cleanEmail = (raw?: string | null): string | null => {
  const e = (raw ?? '').trim();
  if (!e) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || e.length > 200) throw new BadRequestException('Enter a valid e-mail address');
  return e;
};
const text = (raw: string | null | undefined, max: number): string | null => {
  const t = (raw ?? '').trim();
  return t ? t.slice(0, max) : null;
};
const radius = (r?: number | null) => Math.min(JOB_RADIUS_MAX_M, Math.max(JOB_RADIUS_MIN_M, Math.round(r ?? JOB_RADIUS_DEFAULT_M)));
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/**
 * Field jobs add-on: job types (form, proof, customer messages), customers, jobs assigned to Tracker-app staff with a
 * status flow, proof photos / signature / customer code, staff-created jobs that wait for approval, automatic arrival
 * when the assignee's phone reaches the job, and customer messages (SMS / e-mail / Arattai) with a tracking link.
 */
@Injectable()
export class FieldJobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('FieldJobs');
  private readonly webUrl = loadEnv().webUrl.replace(/\/+$/, '');
  private timer: NodeJS.Timeout | null = null;
  private planTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly attendance: AttendanceService,
    @Optional() private readonly live?: LiveStateService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly messages?: SystemMessagesService,
    @Optional() private readonly mailer?: MailerService,
    @Optional() private readonly push?: TrackerPushService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.FIELD_JOBS_ARRIVAL === 'off') return;
    this.timer = setInterval(() => void this.arrivalSweep().catch((e: Error) => this.logger.warn(`Arrival check failed: ${e.message}`)), ARRIVE_EVERY_MS);
    this.timer.unref?.();
    this.planTimer = setInterval(() => void this.planSweep().catch((e: Error) => this.logger.warn(`Recurring jobs failed: ${e.message}`)), PLAN_EVERY_MS);
    this.planTimer.unref?.();
    setTimeout(() => void this.planSweep().catch(() => undefined), 60_000).unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.planTimer) clearInterval(this.planTimer);
  }

  // ───────────── settings ─────────────

  async settings(companyId: string): Promise<JobSettingsDto> {
    const s = await this.prisma.fieldJobSettings.findUnique({ where: { companyId } });
    return s
      ? { staffCanCreate: s.staffCanCreate, staffCanReject: s.staffCanReject, autoArrive: s.autoArrive, numberPrefix: s.numberPrefix, failReasons: s.failReasons ?? [], assignMany: s.assignMany, upiId: s.upiId ?? null, upiName: s.upiName ?? null, cashHandover: s.cashHandover }
      : { ...DEFAULT_JOB_SETTINGS };
  }

  async saveSettings(ctx: AuthContext, b: Omit<JobSettingsDto, 'failReasons' | 'assignMany'> & { failReasons?: string[]; assignMany?: boolean }): Promise<JobSettingsDto> {
    const upiId = b.upiId === undefined ? undefined : (b.upiId ?? '').trim();
    if (upiId && !UPI_ID_RE.test(upiId)) throw new BadRequestException('UPI ID looks wrong; it should be like shopname@okaxis');
    const cur = await this.settings(ctx.companyId);
    const prefix = (b.numberPrefix ?? 'JOB').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'JOB';
    const reasons = [...new Set((b.failReasons ?? cur.failReasons).map((r) => String(r ?? '').trim().slice(0, 60)).filter(Boolean))].slice(0, FAIL_REASONS_MAX);
    const data = { staffCanCreate: !!b.staffCanCreate, staffCanReject: !!b.staffCanReject, autoArrive: !!b.autoArrive, numberPrefix: prefix, failReasons: reasons, assignMany: b.assignMany ?? cur.assignMany,
      upiId: upiId === undefined ? (cur.upiId ?? null) : upiId || null,
      upiName: b.upiName === undefined ? (cur.upiName ?? null) : (b.upiName ?? '').trim().slice(0, 50) || null,
      cashHandover: b.cashHandover ?? cur.cashHandover ?? false };
    await this.prisma.fieldJobSettings.upsert({ where: { companyId: ctx.companyId }, create: { companyId: ctx.companyId, ...data }, update: data });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'FieldJobSettings', entityId: ctx.companyId, after: data });
    return this.settings(ctx.companyId);
  }

  private async tz(companyId: string): Promise<string> {
    return this.attendance.timezone(companyId);
  }

  // ───────────── job types ─────────────

  private typeDto(t: FieldJobType): JobTypeDto {
    return { id: t.id, name: t.name, color: t.color, durationMin: t.durationMin, proof: proofOf(t.proof), fields: fieldsOf(t.fields), notify: notifyOf(t.notify), isActive: t.isActive, sortOrder: t.sortOrder };
  }

  /** The company's job types; a first "General" type is created when there is none yet. */
  async types(companyId: string, activeOnly = false): Promise<JobTypeDto[]> {
    let rows = await this.prisma.fieldJobType.findMany({ where: { companyId, ...(activeOnly ? { isActive: true } : {}) }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
    if (!rows.length && !activeOnly && !(await this.prisma.fieldJobType.count({ where: { companyId } }))) {
      await this.prisma.fieldJobType.create({ data: { companyId, name: 'General', proof: { photo: 'OPTIONAL', note: 'OPTIONAL' } } }).catch(() => undefined);
      rows = await this.prisma.fieldJobType.findMany({ where: { companyId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
    }
    return rows.map((t) => this.typeDto(t));
  }

  private typeData(b: JobTypeBody) {
    const name = text(b.name, 60);
    if (!name) throw new BadRequestException('Give the job type a name');
    const fields = (b.fields ?? []).map((f) => ({ ...f, id: f.id.trim(), label: f.label.trim().slice(0, 80), options: f.options?.map((o) => o.trim().slice(0, 60)).filter(Boolean) }));
    const err = checkJobFields(fields);
    if (err) throw new BadRequestException(err);
    const color = /^#[0-9a-fA-F]{6}$/.test(b.color ?? '') ? b.color! : '#0f766e';
    return {
      name,
      color,
      durationMin: Math.min(24 * 60, Math.max(5, Math.round(b.durationMin ?? 30))),
      proof: proofOf(b.proof ?? {}) as unknown as Prisma.InputJsonValue,
      fields: fieldsOf(fields) as unknown as Prisma.InputJsonValue,
      notify: notifyOf(b.notify ?? {}) as unknown as Prisma.InputJsonValue,
      isActive: b.isActive !== false,
      sortOrder: Math.round(b.sortOrder ?? 0),
    };
  }

  async createType(ctx: AuthContext, b: JobTypeBody): Promise<JobTypeDto> {
    const data = this.typeData(b);
    if (await this.prisma.fieldJobType.findFirst({ where: { companyId: ctx.companyId, name: { equals: data.name, mode: 'insensitive' } } })) throw new ConflictException('A job type with this name exists');
    const row = await this.prisma.fieldJobType.create({ data: { ...data, companyId: ctx.companyId } });
    await this.audit.record(ctx, { action: 'CREATE', entity: 'FieldJobType', entityId: row.id, after: { name: row.name } });
    return this.typeDto(row);
  }

  async updateType(ctx: AuthContext, id: string, b: JobTypeBody): Promise<JobTypeDto> {
    const before = await this.prisma.fieldJobType.findFirst({ where: { id, companyId: ctx.companyId } });
    if (!before) throw new NotFoundException('Job type not found');
    const data = this.typeData(b);
    if (await this.prisma.fieldJobType.findFirst({ where: { companyId: ctx.companyId, id: { not: id }, name: { equals: data.name, mode: 'insensitive' } } })) throw new ConflictException('A job type with this name exists');
    const row = await this.prisma.fieldJobType.update({ where: { id }, data });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'FieldJobType', entityId: id, before: { name: before.name }, after: { name: row.name } });
    return this.typeDto(row);
  }

  async deleteType(ctx: AuthContext, id: string): Promise<{ ok: true; archived: boolean }> {
    const t = await this.prisma.fieldJobType.findFirst({ where: { id, companyId: ctx.companyId }, include: { _count: { select: { jobs: true } } } });
    if (!t) throw new NotFoundException('Job type not found');
    // Used by jobs: switched off instead, so old jobs keep their type.
    if (t._count.jobs) await this.prisma.fieldJobType.update({ where: { id }, data: { isActive: false } });
    else await this.prisma.fieldJobType.delete({ where: { id } });
    await this.audit.record(ctx, { action: 'DELETE', entity: 'FieldJobType', entityId: id, before: { name: t.name } });
    return { ok: true, archived: t._count.jobs > 0 };
  }

  // ───────────── customers ─────────────

  private customerDto(c: Prisma.FieldCustomerGetPayload<object>, extra?: { jobCount: number; lastJobAt: Date | null }): JobCustomerDto {
    return { id: c.id, name: c.name, contactName: c.contactName, mobile: c.mobile, email: c.email, address: c.address, lat: c.lat, lng: c.lng, radiusM: c.radiusM, branchId: c.branchId, notes: c.notes, isActive: c.isActive, ...(extra ? { jobCount: extra.jobCount, lastJobAt: extra.lastJobAt?.toISOString() ?? null } : {}) };
  }

  async customers(ctx: AuthContext, q?: string, includeInactive = false): Promise<JobCustomerDto[]> {
    const where: Prisma.FieldCustomerWhereInput = {
      companyId: ctx.companyId,
      ...(includeInactive ? {} : { isActive: true }),
      ...(q?.trim() ? { OR: [{ name: { contains: q.trim(), mode: 'insensitive' } }, { mobile: { contains: q.trim() } }, { address: { contains: q.trim(), mode: 'insensitive' } }] } : {}),
    };
    const rows = await this.prisma.fieldCustomer.findMany({ where, orderBy: { name: 'asc' }, take: 2000 });
    const stats = rows.length ? await this.prisma.fieldJob.groupBy({ by: ['customerId'], where: { customerId: { in: rows.map((r) => r.id) } }, _count: { _all: true }, _max: { createdAt: true } }) : [];
    const byId = new Map(stats.map((s) => [s.customerId, s]));
    return rows.map((r) => this.customerDto(r, { jobCount: byId.get(r.id)?._count._all ?? 0, lastJobAt: byId.get(r.id)?._max.createdAt ?? null }));
  }

  private customerData(b: CustomerBody) {
    const name = text(b.name, 120);
    if (!name) throw new BadRequestException('Enter the customer name');
    const hasPos = b.lat != null && b.lng != null;
    if (hasPos && (Math.abs(b.lat!) > 90 || Math.abs(b.lng!) > 180)) throw new BadRequestException('Invalid location');
    return {
      name,
      contactName: text(b.contactName, 80),
      mobile: cleanMobile(b.mobile),
      email: cleanEmail(b.email),
      address: text(b.address, 300),
      lat: hasPos ? b.lat! : null,
      lng: hasPos ? b.lng! : null,
      radiusM: radius(b.radiusM),
      branchId: b.branchId ?? null,
      notes: text(b.notes, 500),
      isActive: b.isActive !== false,
    };
  }

  async createCustomer(ctx: AuthContext, b: CustomerBody): Promise<JobCustomerDto> {
    const data = this.customerData(b);
    await this.checkBranch(ctx, data.branchId);
    const row = await this.prisma.fieldCustomer.create({ data: { ...data, companyId: ctx.companyId } });
    await this.audit.record(ctx, { action: 'CREATE', entity: 'FieldCustomer', entityId: row.id, after: { name: row.name } });
    return this.customerDto(row);
  }

  async updateCustomer(ctx: AuthContext, id: string, b: CustomerBody): Promise<JobCustomerDto> {
    const before = await this.prisma.fieldCustomer.findFirst({ where: { id, companyId: ctx.companyId } });
    if (!before) throw new NotFoundException('Customer not found');
    const data = this.customerData(b);
    await this.checkBranch(ctx, data.branchId);
    const row = await this.prisma.fieldCustomer.update({ where: { id }, data });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'FieldCustomer', entityId: id, before: { name: before.name }, after: { name: row.name } });
    return this.customerDto(row);
  }

  async deleteCustomer(ctx: AuthContext, id: string): Promise<{ ok: true }> {
    const c = await this.prisma.fieldCustomer.findFirst({ where: { id, companyId: ctx.companyId } });
    if (!c) throw new NotFoundException('Customer not found');
    // Jobs keep their copied name / address / contact; the link is cleared.
    await this.prisma.fieldCustomer.update({ where: { id }, data: { isActive: false } });
    await this.audit.record(ctx, { action: 'DELETE', entity: 'FieldCustomer', entityId: id, before: { name: c.name } });
    return { ok: true };
  }

  /** Excel / CSV import rows (already parsed by the web page): name, contact, mobile, e-mail, address, lat, lng, radius. */
  async importCustomers(ctx: AuthContext, rows: CustomerBody[], commit: boolean): Promise<{ rows: { row: number; name: string; action: 'NEW' | 'UPDATE' | 'ERROR'; error?: string }[]; created: number; updated: number }> {
    if (rows.length > 2000) throw new BadRequestException('2,000 rows at most per import');
    const existing = await this.prisma.fieldCustomer.findMany({ where: { companyId: ctx.companyId }, select: { id: true, name: true, mobile: true } });
    const key = (name: string, mobile: string | null) => `${name.trim().toLowerCase()}|${mobile ?? ''}`;
    const byKey = new Map(existing.map((e) => [key(e.name, e.mobile), e.id]));
    const out: { row: number; name: string; action: 'NEW' | 'UPDATE' | 'ERROR'; error?: string }[] = [];
    let created = 0;
    let updated = 0;
    for (let i = 0; i < rows.length; i++) {
      let data: ReturnType<FieldJobsService['customerData']>;
      try {
        data = this.customerData(rows[i]);
      } catch (e) {
        out.push({ row: i + 2, name: rows[i].name ?? '', action: 'ERROR', error: (e as Error).message });
        continue;
      }
      const id = byKey.get(key(data.name, data.mobile));
      out.push({ row: i + 2, name: data.name, action: id ? 'UPDATE' : 'NEW' });
      if (!commit) continue;
      if (id) {
        await this.prisma.fieldCustomer.update({ where: { id }, data });
        updated++;
      } else {
        const row = await this.prisma.fieldCustomer.create({ data: { ...data, companyId: ctx.companyId } });
        byKey.set(key(data.name, data.mobile), row.id);
        created++;
      }
    }
    if (commit && (created || updated)) await this.audit.record(ctx, { action: 'CREATE', entity: 'FieldCustomer', entityId: null, details: { import: true, created, updated } });
    return { rows: out, created, updated };
  }

  private async checkBranch(ctx: AuthContext, branchId: string | null | undefined): Promise<void> {
    if (!branchId) return;
    const ok = await this.prisma.branch.findFirst({ where: { id: branchId, companyId: ctx.companyId }, select: { id: true } });
    if (!ok) throw new BadRequestException('Branch not found');
  }

  // ───────────── staff ─────────────

  /** People with a phone (or any tracker) the caller can see, with their live position and today's load. */
  async staff(ctx: AuthContext, near?: { lat: number; lng: number }): Promise<JobStaffDto[]> {
    const people = await this.prisma.trackedObject.findMany({
      where: { AND: [objectScopeWhere(ctx), { type: 'PERSON', isActive: true }] },
      select: { id: true, name: true, branchId: true },
      orderBy: { name: 'asc' },
      take: 5000,
    });
    const day = localDayKey(Date.now(), await this.tz(ctx.companyId));
    const load = people.length
      ? await this.prisma.fieldJob.groupBy({ by: ['assigneeId', 'status'], where: { companyId: ctx.companyId, day, assigneeId: { in: people.map((p) => p.id) } }, _count: { _all: true } })
      : [];
    const live = (await this.live?.read(people.map((p) => p.id))) ?? new Map();
    const away = new Set(
      people.length
        ? (await this.prisma.attendanceRequest.findMany({ where: { companyId: ctx.companyId, objectId: { in: people.map((p) => p.id) }, status: 'APPROVED', kind: { in: ['LEAVE', 'WFH', 'TOUR'] }, half: null, fromDay: { lte: day }, toDay: { gte: day } }, select: { objectId: true } })).map((r) => r.objectId)
        : [],
    );
    const now = Date.now();
    const rows = people
      .map((p) => {
        const l = live.get(p.id);
        const mine = load.filter((x) => x.assigneeId === p.id);
        const openToday = mine.filter((x) => JOB_ACTIVE.includes(x.status as JobStatus)).reduce((n, x) => n + x._count._all, 0);
        const doneToday = mine.filter((x) => x.status === 'COMPLETED').reduce((n, x) => n + x._count._all, 0);
        const lat = l?.lat ?? null;
        const lng = l?.lng ?? null;
        return {
          objectId: p.id,
          name: p.name,
          branchId: p.branchId,
          lat,
          lng,
          lastSeenAt: l?.fixTime ?? l?.serverTime ?? null,
          openToday,
          doneToday,
          ...(near ? { distanceKm: lat !== null && lng !== null ? Math.round(jobDistanceM(near, { lat, lng }) / 100) / 10 : null } : {}),
          onLeave: away.has(p.id),
          busyNow: mine.some((x) => (x.status === 'ARRIVED' || x.status === 'IN_PROGRESS') && x._count._all > 0),
          stale: !(Date.parse(l?.fixTime ?? l?.serverTime ?? '') > now - 30 * 60_000),
        } as JobStaffDto;
      })
      .map((s) => (s.distanceKm != null ? { ...s, etaMin: Math.max(1, Math.round(((s.distanceKm * 1.4) / 25) * 60)) } : s));
    if (!near) return rows.sort((a, b) => a.name.localeCompare(b.name));
    // Free people with a fresh location first, then by distance plus 3 km for each open job today.
    const score = (s: JobStaffDto) => (s.onLeave ? 1e7 : 0) + (s.distanceKm == null || s.stale ? 1e6 : 0) + (s.busyNow ? 5 : 0) + (s.distanceKm ?? 0) + 3 * s.openToday;
    rows.sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name));
    if (rows[0] && !rows[0].onLeave && rows[0].distanceKm != null && !rows[0].stale) rows[0].suggested = true;
    return rows;
  }

  /** A staff member of the company (for alerts from other field-work services). */
  async staffOf(companyId: string, objectId: string) {
    return this.person(companyId, objectId);
  }

  private async person(companyId: string, objectId: string) {
    const p = await this.prisma.trackedObject.findFirst({ where: { id: objectId, companyId, isActive: true }, select: { id: true, name: true, branchId: true, plateNumber: true, assignments: { where: { toTime: null }, select: { deviceId: true }, take: 1 } } });
    if (!p) throw new BadRequestException('Staff member not found');
    return { id: p.id, name: p.name, branchId: p.branchId, plateNumber: p.plateNumber, deviceId: p.assignments[0]?.deviceId ?? null };
  }

  // ───────────── jobs: DTOs ─────────────

  private async names(rows: JobRow[]): Promise<{ people: Map<string, string>; users: Map<string, string> }> {
    const objIds = [...new Set(rows.flatMap((r) => [r.assigneeId, r.createdByObjectId].filter((x): x is string => !!x)))];
    const userIds = [...new Set(rows.map((r) => r.createdById).filter((x): x is string => !!x))];
    const [objs, users] = await Promise.all([
      objIds.length ? this.prisma.trackedObject.findMany({ where: { id: { in: objIds } }, select: { id: true, name: true } }) : [],
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
    ]);
    return { people: new Map(objs.map((o) => [o.id, o.name])), users: new Map(users.map((u) => [u.id, u.name])) };
  }

  private toDto(r: JobRow, prefix: string, tz: string, n: { people: Map<string, string>; users: Map<string, string> }, extra: { photos: number; signature: boolean }, now = Date.now()): JobDto {
    const dayEnd = localDayRange(r.day, tz).end;
    const windowEnd = r.windowTo !== null ? zonedTimeToUtc(r.day, Math.floor(r.windowTo / 60), r.windowTo % 60, tz) : null;
    const onSite = r.arrivedAt && r.completedAt ? Math.round((r.completedAt.getTime() - r.arrivedAt.getTime()) / 60_000) : null;
    return {
      id: r.id,
      number: jobNumber(prefix, r.number),
      typeId: r.typeId,
      typeName: r.type.name,
      typeColor: r.type.color,
      title: r.title,
      description: r.description,
      status: r.status as JobStatus,
      statusLabel: statusLabel(r.status),
      priority: r.priority as JobPriority,
      customerId: r.customerId,
      customerName: r.customer?.name ?? null,
      contactName: r.contactName,
      contactMobile: r.contactMobile,
      contactEmail: r.contactEmail,
      address: r.address,
      lat: r.lat,
      lng: r.lng,
      radiusM: r.radiusM,
      branchId: r.branchId,
      day: r.day,
      windowFrom: r.windowFrom,
      windowTo: r.windowTo,
      assigneeId: r.assigneeId,
      assigneeName: r.assigneeId ? (n.people.get(r.assigneeId) ?? null) : null,
      createdAt: r.createdAt.toISOString(),
      createdBy: r.createdById ? (n.users.get(r.createdById) ?? null) : r.createdByObjectId ? (n.people.get(r.createdByObjectId) ?? null) : null,
      byStaff: !!r.createdByObjectId,
      acceptedAt: r.acceptedAt?.toISOString() ?? null,
      startedAt: r.startedAt?.toISOString() ?? null,
      arrivedAt: r.arrivedAt?.toISOString() ?? null,
      workStartedAt: r.workStartedAt?.toISOString() ?? null,
      completedAt: r.completedAt?.toISOString() ?? null,
      closeReason: r.closeReason,
      retryDay: r.retryDay,
      routeSeq: r.routeSeq,
      followedUpAt: r.followedUpAt?.toISOString() ?? null,
      note: r.note,
      answers: (r.answers as Record<string, unknown>) ?? {},
      photoCount: extra.photos,
      hasSignature: extra.signature,
      otpVerified: !!r.otpVerifiedAt,
      travelKm: r.travelKm,
      onSiteMin: onSite,
      late: isLate(r, dayEnd, windowEnd, now),
      rating: r.rating,
      arrivedDistM: r.arrivedDistM,
      completedDistM: r.completedDistM,
      awayFromPlace: isAway(r),
      doneTooFast: !!(r.arrivedAt && r.completedAt && r.completedAt.getTime() - r.arrivedAt.getTime() < JOB_TOO_FAST_SEC * 1000),
      collected: r.collectedPaise === null ? null : r.collectedPaise / 100,
      collectMethod: (r.collectMethod as CollectMethod | null) ?? null,
      collectRef: r.collectRef,
      orderItems: Array.isArray(r.orderItems) ? (r.orderItems as unknown as JobOrderItem[]) : [],
      planId: r.planId,
    };
  }

  private async photoCounts(ids: string[]): Promise<Map<string, { photos: number; signature: boolean }>> {
    const rows = ids.length ? await this.prisma.fieldJobPhoto.groupBy({ by: ['jobId', 'kind'], where: { jobId: { in: ids } }, _count: { _all: true } }) : [];
    const out = new Map<string, { photos: number; signature: boolean }>();
    for (const r of rows) {
      const cur = out.get(r.jobId) ?? { photos: 0, signature: false };
      if (r.kind === 'SIGNATURE') cur.signature = true;
      else cur.photos += r._count._all;
      out.set(r.jobId, cur);
    }
    return out;
  }

  private async dtos(companyId: string, rows: JobRow[]): Promise<JobDto[]> {
    const [s, tz, n, counts] = await Promise.all([this.settings(companyId), this.tz(companyId), this.names(rows), this.photoCounts(rows.map((r) => r.id))]);
    return rows.map((r) => this.toDto(r, s.numberPrefix, tz, n, counts.get(r.id) ?? { photos: 0, signature: false }));
  }

  private async detail(companyId: string, id: string): Promise<JobDetailDto> {
    const r = await this.prisma.fieldJob.findFirst({ where: { id, companyId }, include: { type: true, customer: { select: { name: true } }, events: { orderBy: { at: 'asc' } }, photos: { orderBy: { takenAt: 'asc' } } } });
    if (!r) throw new NotFoundException('Job not found');
    const [dto] = await this.dtos(companyId, [r]);
    const byIds = [...new Set(r.events.flatMap((e) => [e.byUserId, e.byObjectId].filter((x): x is string => !!x)))];
    const [users, objs] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: byIds } }, select: { id: true, name: true } }),
      this.prisma.trackedObject.findMany({ where: { id: { in: byIds } }, select: { id: true, name: true } }),
    ]);
    const who = new Map([...users, ...objs].map((x) => [x.id, x.name]));
    const placeOn = proofOf(r.type.proof).placeCheck !== 'OFF';
    const events: JobEventDto[] = r.events.map((e) => {
      const distM = r.lat !== null && r.lng !== null && e.lat !== null && e.lng !== null ? Math.round(jobDistanceM({ lat: r.lat, lng: r.lng }, { lat: e.lat, lng: e.lng })) : null;
      const away = placeOn && distM !== null && AT_PLACE_STEPS.includes(e.status as JobStatus) && distM > jobPlaceRadiusM(r.radiusM);
      return { at: e.at.toISOString(), status: e.status as JobStatus, by: who.get(e.byUserId ?? e.byObjectId ?? '') ?? null, note: e.note, lat: e.lat, lng: e.lng, auto: e.auto, distM, away };
    });
    const photos: JobPhotoDto[] = r.photos.map((p) => ({ id: p.id, kind: p.kind as JobPhotoDto['kind'], width: p.width, height: p.height, takenAt: p.takenAt.toISOString(), lat: p.lat, lng: p.lng }));
    return { ...dto, type: this.typeDto(r.type), events, photos };
  }

  // ───────────── jobs: admin ─────────────

  private scopeWhere(ctx: AuthContext): Prisma.FieldJobWhereInput {
    if (ctx.dataScope === 'COMPANY') return { companyId: ctx.companyId };
    // Assigned scope: jobs of the branches / people they can see, plus unassigned jobs of their branches.
    return { companyId: ctx.companyId, OR: [{ branchId: { in: ctx.branchIds } }, { assigneeId: { in: ctx.objectIds } }] };
  }

  async list(ctx: AuthContext, q: JobListQuery): Promise<JobListDto> {
    const where: Prisma.FieldJobWhereInput = {
      AND: [
        this.scopeWhere(ctx),
        q.from && isDayKey(q.from) ? { day: { gte: q.from } } : {},
        q.to && isDayKey(q.to) ? { day: { lte: q.to } } : {},
        q.assigneeId === 'none' ? { assigneeId: null } : q.assigneeId ? { assigneeId: q.assigneeId } : {},
        q.customerId ? { customerId: q.customerId } : {},
        q.typeId ? { typeId: q.typeId } : {},
        q.q?.trim()
          ? {
              OR: [
                { title: { contains: q.q.trim(), mode: 'insensitive' } },
                { address: { contains: q.q.trim(), mode: 'insensitive' } },
                { contactName: { contains: q.q.trim(), mode: 'insensitive' } },
                { contactMobile: { contains: q.q.trim() } },
                ...(/^\D*\d+$/.test(q.q.trim()) ? [{ number: Number(q.q.trim().replace(/\D/g, '')) }] : []),
              ],
            }
          : {},
      ],
    };
    const statuses = (q.status ?? '').split(',').filter((s) => (JOB_STATUSES as readonly string[]).includes(s));
    const pageSize = Math.min(500, Math.max(1, q.pageSize ?? 200));
    const page = Math.max(1, q.page ?? 1);
    const [rows, total, grouped] = await Promise.all([
      this.prisma.fieldJob.findMany({ where: statuses.length ? { AND: [where, { status: { in: statuses } }] } : where, include: { type: true, customer: { select: { name: true } } }, orderBy: [{ day: 'desc' }, { windowFrom: 'asc' }, { number: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.fieldJob.count({ where: statuses.length ? { AND: [where, { status: { in: statuses } }] } : where }),
      this.prisma.fieldJob.groupBy({ by: ['status'], where, _count: { _all: true } }),
    ]);
    return { jobs: await this.dtos(ctx.companyId, rows), total, counts: Object.fromEntries(grouped.map((g) => [g.status, g._count._all])) };
  }

  async get(ctx: AuthContext, id: string): Promise<JobDetailDto> {
    const ok = await this.prisma.fieldJob.findFirst({ where: { AND: [this.scopeWhere(ctx), { id }] }, select: { id: true } });
    if (!ok) throw new NotFoundException('Job not found');
    return this.detail(ctx.companyId, id);
  }

  private async jobData(companyId: string, b: JobBody, tz: string) {
    const type = await this.prisma.fieldJobType.findFirst({ where: { id: b.typeId, companyId } });
    if (!type) throw new BadRequestException('Choose a job type');
    const title = text(b.title, 120);
    if (!title) throw new BadRequestException('Give the job a title');
    if (!isDayKey(b.day)) throw new BadRequestException('Choose the job date');
    const today = localDayKey(Date.now(), tz);
    if (b.day < addDays(today, -31) || b.day > addDays(today, 366)) throw new BadRequestException('Choose a date within a year');
    const wf = b.windowFrom ?? null;
    const wt = b.windowTo ?? null;
    if ((wf !== null && (wf < 0 || wf > 1440)) || (wt !== null && (wt < 0 || wt > 1440)) || (wf !== null && wt !== null && wt <= wf)) throw new BadRequestException('The time window must end after it starts');
    let customer: Prisma.FieldCustomerGetPayload<object> | null = null;
    if (b.customerId) {
      customer = await this.prisma.fieldCustomer.findFirst({ where: { id: b.customerId, companyId } });
      if (!customer) throw new BadRequestException('Customer not found');
    }
    const hasPos = b.lat != null && b.lng != null;
    if (hasPos && (Math.abs(b.lat!) > 90 || Math.abs(b.lng!) > 180)) throw new BadRequestException('Invalid location');
    return {
      type,
      data: {
        typeId: type.id,
        title,
        description: text(b.description, JOB_NOTE_MAX),
        priority: b.priority ?? 'NORMAL',
        customerId: customer?.id ?? null,
        contactName: text(b.contactName, 80) ?? customer?.contactName ?? null,
        contactMobile: cleanMobile(b.contactMobile) ?? customer?.mobile ?? null,
        contactEmail: cleanEmail(b.contactEmail) ?? customer?.email ?? null,
        address: text(b.address, 300) ?? customer?.address ?? null,
        lat: hasPos ? b.lat! : (customer?.lat ?? null),
        lng: hasPos ? b.lng! : (customer?.lng ?? null),
        radiusM: b.radiusM != null ? radius(b.radiusM) : (customer?.radiusM ?? JOB_RADIUS_DEFAULT_M),
        day: b.day,
        windowFrom: wf,
        windowTo: wt,
        branchId: b.branchId ?? customer?.branchId ?? null,
      },
    };
  }

  /** Next job number for the company (atomic). */
  private async nextNumber(tx: Prisma.TransactionClient, companyId: string): Promise<number> {
    const s = await tx.fieldJobSettings.upsert({ where: { companyId }, create: { companyId, lastNumber: 1 }, update: { lastNumber: { increment: 1 } } });
    return s.lastNumber;
  }

  async create(ctx: AuthContext, b: JobBody): Promise<JobDetailDto> {
    const tz = await this.tz(ctx.companyId);
    const { data } = await this.jobData(ctx.companyId, b, tz);
    await this.checkBranch(ctx, data.branchId);
    const assignee = b.assigneeId ? await this.person(ctx.companyId, b.assigneeId) : null;
    const status: JobStatus = assignee ? 'ASSIGNED' : 'UNASSIGNED';
    const row = await this.prisma.$transaction(async (tx) => {
      const number = await this.nextNumber(tx, ctx.companyId);
      return tx.fieldJob.create({ data: { ...data, companyId: ctx.companyId, number, status, assigneeId: assignee?.id ?? null, createdById: ctx.userId, branchId: data.branchId ?? assignee?.branchId ?? null, events: { create: { status, byUserId: ctx.userId } } } });
    });
    await this.audit.record(ctx, { action: 'CREATE', entity: 'FieldJob', entityId: row.id, after: { number: row.number, title: row.title, assignee: assignee?.name ?? null, day: row.day } });
    if (assignee) await this.afterStatus(row.id, 'ASSIGNED');
    return this.detail(ctx.companyId, row.id);
  }

  async update(ctx: AuthContext, id: string, b: JobBody): Promise<JobDetailDto> {
    const before = await this.prisma.fieldJob.findFirst({ where: { AND: [this.scopeWhere(ctx), { id }] } });
    if (!before) throw new NotFoundException('Job not found');
    if (JOB_CLOSED.includes(before.status as JobStatus)) throw new ConflictException('This job is closed');
    const tz = await this.tz(ctx.companyId);
    const { data } = await this.jobData(ctx.companyId, b, tz);
    await this.checkBranch(ctx, data.branchId);
    const assignee = b.assigneeId ? await this.person(ctx.companyId, b.assigneeId) : null;
    const reassigned = (assignee?.id ?? null) !== before.assigneeId;
    const status: JobStatus = !reassigned ? (before.status as JobStatus) : assignee ? 'ASSIGNED' : 'UNASSIGNED';
    await this.prisma.fieldJob.update({
      where: { id },
      data: {
        ...data,
        assigneeId: assignee?.id ?? null,
        status,
        ...(reassigned ? { acceptedAt: null, startedAt: null, arrivedAt: null, workStartedAt: null, events: { create: { status, byUserId: ctx.userId, note: assignee ? `Assigned to ${assignee.name}` : 'Unassigned' } } } : {}),
      },
    });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'FieldJob', entityId: id, before: { title: before.title, assigneeId: before.assigneeId, day: before.day }, after: { title: data.title, assigneeId: assignee?.id ?? null, day: data.day } });
    if (reassigned && assignee) await this.afterStatus(id, 'ASSIGNED');
    return this.detail(ctx.companyId, id);
  }

  /** Admin status change: cancel, close either way, approve / reject a staff job, put back. */
  async setStatus(ctx: AuthContext, id: string, to: JobStatus, note?: string): Promise<JobDetailDto> {
    const job = await this.prisma.fieldJob.findFirst({ where: { AND: [this.scopeWhere(ctx), { id }] } });
    if (!job) throw new NotFoundException('Job not found');
    const from = job.status as JobStatus;
    if (from === 'PENDING_APPROVAL') {
      if (to !== 'REJECTED' && to !== 'ACCEPTED' && to !== 'ASSIGNED') throw new BadRequestException('Approve or reject this job');
    } else if (!canMove(from, to, 'admin')) throw new ConflictException(`A job that is ${statusLabel(from).toLowerCase()} can't be moved to ${statusLabel(to).toLowerCase()}`);
    if ((to === 'ASSIGNED' || to === 'ACCEPTED') && !job.assigneeId) throw new BadRequestException('Assign the job to someone first');
    const reason = text(note, 300);
    if ((to === 'CANCELLED' || to === 'REJECTED' || to === 'FAILED') && !reason) throw new BadRequestException('Give a reason');
    await this.move(job, to, { byUserId: ctx.userId, note: reason });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'FieldJob', entityId: id, before: { status: from }, after: { status: to, note: reason } });
    return this.detail(ctx.companyId, id);
  }

  async remove(ctx: AuthContext, id: string): Promise<{ ok: true }> {
    const job = await this.prisma.fieldJob.findFirst({ where: { AND: [this.scopeWhere(ctx), { id }] } });
    if (!job) throw new NotFoundException('Job not found');
    if (!['UNASSIGNED', 'ASSIGNED', 'CANCELLED', 'REJECTED', 'PENDING_APPROVAL'].includes(job.status)) throw new ConflictException('Only jobs that were not started can be deleted; cancel it instead');
    await this.prisma.fieldJob.delete({ where: { id } });
    await rm(join(FIELD_JOBS_DIR, job.companyId, job.id), { recursive: true, force: true }).catch(() => undefined);
    await this.audit.record(ctx, { action: 'DELETE', entity: 'FieldJob', entityId: id, before: { number: job.number, title: job.title } });
    return { ok: true };
  }

  // ───────────── needs action / follow-up / assign many ─────────────

  /** Jobs the office should look at now: not done (not followed up, last 14 days), nobody assigned, started late. */
  async needsAction(ctx: AuthContext): Promise<JobsNeedActionDto> {
    const tz = await this.tz(ctx.companyId);
    const now = Date.now();
    const today = localDayKey(now, tz);
    const nowMin = Math.round((now - localDayRange(today, tz).start) / 60_000);
    const inc = { type: true, customer: { select: { name: true } } } as const;
    const [failed, unassigned, open] = await Promise.all([
      this.prisma.fieldJob.findMany({ where: { AND: [this.scopeWhere(ctx), { status: 'FAILED', followedUpAt: null, day: { gte: addDays(today, -14) } }] }, include: inc, orderBy: [{ day: 'desc' }], take: 200 }),
      this.prisma.fieldJob.findMany({ where: { AND: [this.scopeWhere(ctx), { status: 'UNASSIGNED', day: { lte: addDays(today, 1) } }] }, include: inc, orderBy: [{ day: 'asc' }, { windowFrom: 'asc' }], take: 200 }),
      this.prisma.fieldJob.findMany({ where: { AND: [this.scopeWhere(ctx), { status: { in: ['ASSIGNED', 'ACCEPTED'] }, day: { lte: today } }] }, include: inc, orderBy: [{ day: 'asc' }, { windowFrom: 'asc' }], take: 300 }),
    ]);
    const late = open.filter((j) => j.day < today || (j.windowFrom !== null && nowMin > j.windowFrom + 15));
    const [f, u, l] = await Promise.all([this.dtos(ctx.companyId, failed), this.dtos(ctx.companyId, unassigned), this.dtos(ctx.companyId, late)]);
    return { failed: f, unassigned: u, late: l };
  }

  /** A not-done job given to someone again: a new job (same customer, place and details) for the chosen day; the old one is marked followed up. */
  /** Web "Routes today": every staff member with jobs that day, stops in visiting order, progress and where the phone is. */
  async routesToday(ctx: AuthContext, dayIn?: string): Promise<RoutesTodayDto> {
    const tz = await this.tz(ctx.companyId);
    const now = Date.now();
    const today = localDayKey(now, tz);
    const day = dayIn && isDayKey(dayIn) ? dayIn : today;
    const nowMin = Math.round((now - localDayRange(today, tz).start) / 60_000);
    const jobs = await this.prisma.fieldJob.findMany({
      where: { AND: [this.scopeWhere(ctx), { day, assigneeId: { not: null }, status: { notIn: ['CANCELLED', 'PENDING_APPROVAL', 'REJECTED'] } }] },
      select: { id: true, number: true, title: true, status: true, windowFrom: true, lat: true, lng: true, routeSeq: true, assigneeId: true, completedAt: true, customer: { select: { name: true } } },
      take: 3000,
    });
    const prefix = (await this.settings(ctx.companyId)).numberPrefix;
    const ids = [...new Set(jobs.map((j) => j.assigneeId!))];
    const [people, live] = await Promise.all([
      this.prisma.trackedObject.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
      this.live ? this.live.read(ids) : Promise.resolve(new Map()),
    ]);
    const staff = people.map((p) => {
      const mine = jobs.filter((j) => j.assigneeId === p.id);
      // Visiting order: office order first, then finished ones by finish time, then by booked time.
      mine.sort((a, b) => (a.routeSeq ?? 999) - (b.routeSeq ?? 999) || (a.completedAt?.getTime() ?? 9e15) - (b.completedAt?.getTime() ?? 9e15) || (a.windowFrom ?? 9999) - (b.windowFrom ?? 9999));
      const placed = mine.filter((j) => j.lat !== null && j.lng !== null);
      const km = placed.slice(1).reduce((n, x, i) => n + jobDistanceM({ lat: placed[i].lat!, lng: placed[i].lng! }, { lat: x.lat!, lng: x.lng! }) / 1000, 0);
      const l = live.get(p.id);
      return {
        objectId: p.id,
        name: p.name,
        jobs: mine.map((j) => ({ id: j.id, number: jobNumber(prefix, j.number), title: j.title, customerName: j.customer?.name ?? null, status: j.status as JobStatus, windowFrom: j.windowFrom, lat: j.lat, lng: j.lng, routeSeq: j.routeSeq })),
        done: mine.filter((j) => j.status === 'COMPLETED').length,
        notDone: mine.filter((j) => j.status === 'FAILED').length,
        open: mine.filter((j) => JOB_ACTIVE.includes(j.status as JobStatus)).length,
        km: Math.round(km * 10) / 10,
        late: day === today ? mine.filter((j) => ['ASSIGNED', 'ACCEPTED'].includes(j.status) && j.windowFrom !== null && nowMin > j.windowFrom + 15).length : 0,
        at: l && l.lat != null && l.lng != null ? { lat: l.lat, lng: l.lng, at: l.fixTime ?? l.serverTime } : null,
      };
    });
    return { day, staff: staff.sort((a, b) => a.name.localeCompare(b.name)) };
  }

  /** Web "Cash handover": what each staff member collected on a day (cash / UPI / other) and whether the cash was received. */
  async cashDay(ctx: AuthContext, dayIn?: string): Promise<CashDayDto> {
    const tz = await this.tz(ctx.companyId);
    const day = dayIn && isDayKey(dayIn) ? dayIn : localDayKey(Date.now(), tz);
    const jobs = await this.prisma.fieldJob.findMany({
      where: { AND: [this.scopeWhere(ctx), { day, assigneeId: { not: null }, collectedPaise: { gt: 0 } }] },
      select: { assigneeId: true, collectedPaise: true, collectMethod: true },
      take: 5000,
    });
    const ids = [...new Set(jobs.map((j) => j.assigneeId!))];
    const [people, got] = await Promise.all([
      this.prisma.trackedObject.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
      this.prisma.fieldCashHandover.findMany({ where: { companyId: ctx.companyId, day, objectId: { in: ids } } }),
    ]);
    const users = await this.prisma.user.findMany({ where: { id: { in: got.map((g) => g.receivedById).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
    const staff = people.map((p) => {
      const mine = jobs.filter((j) => j.assigneeId === p.id);
      const sum = (m: (x: string | null) => boolean) => mine.filter((j) => m(j.collectMethod)).reduce((n, j) => n + (j.collectedPaise ?? 0), 0) / 100;
      const g = got.find((x) => x.objectId === p.id);
      return {
        objectId: p.id,
        name: p.name,
        jobs: mine.length,
        cash: sum((m) => m === 'CASH' || m === null),
        upi: sum((m) => m === 'UPI'),
        other: sum((m) => m !== null && m !== 'CASH' && m !== 'UPI'),
        received: g ? { amount: g.amountPaise / 100, byName: users.find((u) => u.id === g.receivedById)?.name ?? null, at: g.receivedAt.toISOString(), note: g.note } : null,
      };
    });
    return { day, staff: staff.sort((a, b) => a.name.localeCompare(b.name)) };
  }

  /** Mark a day's cash as received from a staff member (amount may differ: short or extra shows on the page). */
  async cashReceive(ctx: AuthContext, b: { objectId: string; day: string; amount: number; note?: string | null }): Promise<CashDayDto> {
    if (!(await this.settings(ctx.companyId)).cashHandover) throw new ForbiddenException('Switch on "Cash handover" in Field jobs → Settings');
    if (!isDayKey(b.day)) throw new BadRequestException('Choose a day');
    if (!(b.amount >= 0 && b.amount <= 10_000_000)) throw new BadRequestException('Enter the amount received');
    const who = await this.person(ctx.companyId, b.objectId);
    const data = { amountPaise: Math.round(b.amount * 100), note: (b.note ?? '').trim().slice(0, 200) || null, receivedById: ctx.userId, receivedAt: new Date() };
    await this.prisma.fieldCashHandover.upsert({ where: { companyId_objectId_day: { companyId: ctx.companyId, objectId: who.id, day: b.day } }, create: { companyId: ctx.companyId, objectId: who.id, day: b.day, ...data }, update: data });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'FieldCashHandover', entityId: who.id, after: { day: b.day, amount: b.amount } });
    return this.cashDay(ctx, b.day);
  }

  /** Undo "Mark received". */
  async cashUndo(ctx: AuthContext, b: { objectId: string; day: string }): Promise<CashDayDto> {
    await this.prisma.fieldCashHandover.deleteMany({ where: { companyId: ctx.companyId, objectId: b.objectId, day: b.day } });
    await this.audit.record(ctx, { action: 'DELETE', entity: 'FieldCashHandover', entityId: b.objectId, details: { day: b.day } });
    return this.cashDay(ctx, b.day);
  }

  /** Phone: UPI payment QR (SVG) for the amount on one of the staff member's own jobs. */
  async phoneUpiQr(deviceId: string, id: string, amount: number): Promise<{ svg: string; link: string; upiId: string; name: string | null }> {
    const p = await this.requirePhone(deviceId);
    if (!p.settings.upiId) throw new BadRequestException('Your company has not added a UPI ID yet');
    if (!(amount > 0 && amount <= 1_000_000)) throw new BadRequestException('Enter the amount first');
    const job = await this.prisma.fieldJob.findFirst({ where: { id, assigneeId: p.objectId }, select: { number: true } });
    if (!job) throw new NotFoundException('Job not found');
    const link = upiLink(p.settings.upiId, p.settings.upiName ?? p.companyName, amount, jobNumber(p.settings.numberPrefix, job.number));
    const svg = await QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return { svg, link, upiId: p.settings.upiId, name: p.settings.upiName ?? p.companyName };
  }

  async followUp(ctx: AuthContext, id: string, b: { assigneeId?: string | null; day: string }): Promise<JobDetailDto> {
    const job = await this.prisma.fieldJob.findFirst({ where: { AND: [this.scopeWhere(ctx), { id }] } });
    if (!job) throw new NotFoundException('Job not found');
    if (job.status !== 'FAILED') throw new ConflictException('Only a job that could not be completed can be followed up');
    if (!isDayKey(b.day)) throw new BadRequestException('Choose a day');
    const assignee = b.assigneeId ? await this.person(ctx.companyId, b.assigneeId) : null;
    const status: JobStatus = assignee ? 'ASSIGNED' : 'UNASSIGNED';
    const newId = await this.prisma.$transaction(async (tx) => {
      const number = await this.nextNumber(tx, ctx.companyId);
      const created = await tx.fieldJob.create({
        data: { companyId: job.companyId, branchId: job.branchId, number, typeId: job.typeId, customerId: job.customerId, title: job.title, description: job.description, priority: job.priority, contactName: job.contactName, contactMobile: job.contactMobile, contactEmail: job.contactEmail, address: job.address, lat: job.lat, lng: job.lng, radiusM: job.radiusM, day: b.day, windowFrom: job.windowFrom, windowTo: job.windowTo, assigneeId: assignee?.id ?? null, createdById: ctx.userId, status, events: { create: { status, byUserId: ctx.userId, note: `Follow-up of ${jobNumber('', job.number).slice(1)}${job.closeReason ? ` (${job.closeReason})` : ''}` } } },
        select: { id: true },
      });
      const done = await tx.fieldJob.updateMany({ where: { id: job.id, followedUpAt: null }, data: { followedUpAt: new Date() } });
      if (!done.count) throw new ConflictException('This job was already followed up');
      return created.id;
    });
    await this.audit.record(ctx, { action: 'CREATE', entity: 'FieldJob', entityId: newId, details: { followUpOf: job.number, assigneeId: assignee?.id ?? null, day: b.day } });
    if (assignee) await this.afterStatus(newId, 'ASSIGNED').catch(() => undefined);
    return this.detail(ctx.companyId, newId);
  }

  /** Closes the follow-up of a not-done job without a new visit. */
  async dismissFollowUp(ctx: AuthContext, id: string): Promise<{ ok: true }> {
    const job = await this.prisma.fieldJob.findFirst({ where: { AND: [this.scopeWhere(ctx), { id }] }, select: { id: true, status: true } });
    if (!job) throw new NotFoundException('Job not found');
    await this.prisma.fieldJob.update({ where: { id }, data: { followedUpAt: new Date() } });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'FieldJob', entityId: id, after: { followedUp: true } });
    return { ok: true };
  }

  /** Assign many: ticked jobs that are not started go to one person (and optionally to one day). Needs the company switch. */
  async assignManyJobs(ctx: AuthContext, b: { ids: string[]; assigneeId: string; day?: string | null; inOrder?: boolean }): Promise<{ assigned: number; skipped: number }> {
    const ids = [...new Set(b.ids)].slice(0, 200);
    // Plan a route: the order of ids is the visiting order (1, 2, 3 …) the phone keeps.
    const seqOf = (id: string) => (b.inOrder && ids.length > 1 ? ids.indexOf(id) + 1 : null);
    // One job (Needs action → Assign) is always allowed; several at once need the company switch.
    if (ids.length > 1 && !(await this.settings(ctx.companyId)).assignMany) throw new ForbiddenException('Switch on "Assign many jobs at once" in Field jobs → Settings');
    const assignee = await this.person(ctx.companyId, b.assigneeId);
    const day = b.day && isDayKey(b.day) ? b.day : null;
    const jobs = await this.prisma.fieldJob.findMany({ where: { AND: [this.scopeWhere(ctx), { id: { in: ids } }] } });
    let assigned = 0;
    for (const j of jobs) {
      if (!['UNASSIGNED', 'ASSIGNED', 'ACCEPTED'].includes(j.status)) continue;
      if (j.assigneeId === assignee.id && (!day || day === j.day)) {
        if (b.inOrder && ids.length > 1) {
          await this.prisma.fieldJob.update({ where: { id: j.id }, data: { routeSeq: seqOf(j.id) } });
          assigned++;
        }
        continue;
      }
      const changed = j.assigneeId !== assignee.id;
      const ok = await this.prisma.fieldJob.updateMany({
        where: { id: j.id, status: j.status },
        data: { assigneeId: assignee.id, routeSeq: seqOf(j.id), ...(day ? { day } : {}), ...(changed ? { status: 'ASSIGNED', acceptedAt: null, startedAt: null, arrivedAt: null, workStartedAt: null } : {}) },
      });
      if (!ok.count) continue;
      await this.prisma.fieldJobEvent.create({ data: { jobId: j.id, status: changed ? 'ASSIGNED' : j.status, byUserId: ctx.userId, note: changed ? `Assigned to ${assignee.name}` : `Moved to ${day}` } });
      if (changed) await this.afterStatus(j.id, 'ASSIGNED').catch(() => undefined);
      assigned++;
    }
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'FieldJob', entityId: assignee.id, details: { assignMany: ids.length, assigned, day } });
    return { assigned, skipped: ids.length - assigned };
  }

  /** Copies of a job on other days (repeat weekly / monthly, or a list of days). */
  async repeat(ctx: AuthContext, id: string, days: string[]): Promise<{ created: number }> {
    const job = await this.prisma.fieldJob.findFirst({ where: { AND: [this.scopeWhere(ctx), { id }] } });
    if (!job) throw new NotFoundException('Job not found');
    const list = [...new Set(days.filter(isDayKey))].filter((d) => d !== job.day).slice(0, 60);
    let created = 0;
    for (const day of list) {
      await this.prisma.$transaction(async (tx) => {
        const number = await this.nextNumber(tx, ctx.companyId);
        const status: JobStatus = job.assigneeId ? 'ASSIGNED' : 'UNASSIGNED';
        await tx.fieldJob.create({
          data: { companyId: job.companyId, branchId: job.branchId, number, typeId: job.typeId, customerId: job.customerId, title: job.title, description: job.description, priority: job.priority, contactName: job.contactName, contactMobile: job.contactMobile, contactEmail: job.contactEmail, address: job.address, lat: job.lat, lng: job.lng, radiusM: job.radiusM, day, windowFrom: job.windowFrom, windowTo: job.windowTo, assigneeId: job.assigneeId, createdById: ctx.userId, status, events: { create: { status, byUserId: ctx.userId, note: `Repeat of ${jobNumber('', job.number).slice(1)}` } } },
        });
      });
      created++;
    }
    await this.audit.record(ctx, { action: 'CREATE', entity: 'FieldJob', entityId: id, details: { repeatOf: job.number, created } });
    return { created };
  }

  // ───────────── status changes (shared) ─────────────

  private async move(job: FieldJob, to: JobStatus, by: { byUserId?: string; byObjectId?: string; auto?: boolean; note?: string | null; lat?: number | null; lng?: number | null; at?: Date | null }, extra: Prisma.FieldJobUpdateInput = {}): Promise<void> {
    const now = by.at ?? new Date();
    const stamp = STAMP[to];
    const data: Prisma.FieldJobUpdateInput = { ...extra, status: to, ...(stamp ? { [stamp]: now } : {}) };
    if (to === 'CANCELLED' || to === 'REJECTED' || to === 'FAILED') data.closeReason = by.note ?? null;
    if (to === 'REJECTED' && job.status !== 'PENDING_APPROVAL') {
      // Staff handed it back: unassigned again for the admin to give to someone else.
      data.status = 'UNASSIGNED';
      data.assigneeId = null;
      data.closeReason = null;
    }
    const updated = await this.prisma.fieldJob.updateMany({ where: { id: job.id, status: job.status }, data: data as Prisma.FieldJobUpdateManyMutationInput & { assigneeId?: string | null } });
    if (!updated.count) throw new ConflictException('The job changed meanwhile; refresh and try again');
    await this.prisma.fieldJobEvent.create({ data: { jobId: job.id, at: now, status: to, byUserId: by.byUserId ?? null, byObjectId: by.byObjectId ?? null, auto: !!by.auto, note: by.note ?? null, lat: by.lat ?? null, lng: by.lng ?? null } });
    await this.afterStatus(job.id, to).catch((e: Error) => this.logger.warn(`After ${to} of job ${job.id}: ${e.message}`));
  }

  /** Side effects of a status: travel distance on arrival, customer messages, admin alerts. */
  private async afterStatus(jobId: string, to: JobStatus): Promise<void> {
    const job = await this.prisma.fieldJob.findUnique({ where: { id: jobId }, include: { type: true } });
    if (!job) return;
    if (to === 'ARRIVED' && job.startedAt && job.assigneeId) await this.recordTravel(job).catch(() => undefined);
    // Push to the staff phone: a new job for today / tomorrow (not the far-ahead recurring ones), or one called off.
    if (this.push && job.assigneeId && (to === 'ASSIGNED' || to === 'CANCELLED')) {
      const today = localDayKey(Date.now(), await this.tz(job.companyId));
      if (job.day >= today && job.day <= addDays(today, 1)) {
        const when = `${job.day === today ? 'Today' : 'Tomorrow'}${job.windowFrom !== null ? ` ${String(Math.floor(job.windowFrom / 60)).padStart(2, '0')}:${String(job.windowFrom % 60).padStart(2, '0')}` : ''}`;
        const place = job.address ? ` · ${job.address}` : '';
        // Reached by push: mark it told, so the upload-reply notification does not repeat it.
        void this.push
          .toPeople([job.assigneeId], to === 'ASSIGNED' ? `New job: ${job.title}` : `Job cancelled: ${job.title}`, `${when}${place}`, { screen: 'job', id: job.id })
          .then((n) => (n > 0 ? this.prisma.fieldJob.update({ where: { id: job.id }, data: { phoneToldStatus: to } }) : null))
          .catch(() => undefined);
      }
    }
    if ((to === 'FAILED' || to === 'REJECTED') && job.assigneeId) {
      const p = await this.person(job.companyId, job.assigneeId).catch(() => null);
      if (p) await this.attendance.raiseFor(job.companyId, p, 'FIELD_JOB', `${to === 'FAILED' ? 'Could not complete' : 'Handed back'} ${job.title}${job.closeReason ? `: ${job.closeReason}` : ''}`).catch(() => undefined);
    }
    await this.notifyCustomer(job, to).catch((e: Error) => this.logger.warn(`Customer message for job ${jobId}: ${e.message}`));
  }

  /** km travelled between "On the way" and arrival, from the assignee's positions. */
  private async recordTravel(job: FieldJob): Promise<void> {
    const dev = await this.prisma.deviceAssignment.findFirst({ where: { objectId: job.assigneeId!, toTime: null }, select: { deviceId: true } });
    if (!dev || !job.startedAt) return;
    const pts = await this.prisma.position.findMany({ where: { deviceId: dev.deviceId, fixTime: { gte: job.startedAt, lte: job.arrivedAt ?? new Date() } }, select: { lat: true, lng: true }, orderBy: { fixTime: 'asc' }, take: 20_000 });
    let m = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = jobDistanceM(pts[i - 1], pts[i]);
      if (d < 5_000) m += d;
    }
    await this.prisma.fieldJob.update({ where: { id: job.id }, data: { travelKm: Math.round(m / 100) / 10 } });
  }

  // ───────────── customer messages ─────────────

  private async notifyCustomer(job: FieldJob & { type: FieldJobType }, step: JobStatus): Promise<void> {
    const rules = notifyOf(job.type.notify);
    if (!rules.channels.length || !(rules.steps as string[]).includes(step)) return;
    if (!job.contactMobile && !job.contactEmail) return;
    const [company, staff, s] = await Promise.all([
      this.prisma.company.findUnique({ where: { id: job.companyId }, select: { name: true } }),
      job.assigneeId ? this.prisma.trackedObject.findUnique({ where: { id: job.assigneeId }, select: { name: true } }) : null,
      this.settings(job.companyId),
    ]);
    let link: string | null = null;
    if (step === 'ON_THE_WAY' && rules.trackingLink && job.assigneeId) link = await this.trackingLink(job).catch(() => null);
    if (step === 'COMPLETED') link = `${this.webUrl}/job/${await this.ensureShareToken(job)}`;
    const msg = customerText(step, { company: company?.name ?? 'VeeTrax', staff: staff?.name ?? 'Our staff', job: jobNumber(s.numberPrefix, job.number), link });
    const subject = `${company?.name ?? 'VeeTrax'}: ${jobNumber(s.numberPrefix, job.number)} – ${statusLabel(step)}`;
    for (const ch of rules.channels) {
      if (ch === 'EMAIL' && job.contactEmail && this.mailer) {
        const attachments = step === 'COMPLETED' ? await this.report(job.companyId, job.id).then((x) => [{ filename: x.name, content: x.file, contentType: 'application/pdf' }]).catch(() => undefined) : undefined;
        const r = await this.mailer.sendWithResult({ to: job.contactEmail, subject, attachments, text: msg, html: `<p style="font-family:sans-serif;font-size:15px">${msg.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/(https?:\/\/\S+)/g, '<a href="$1">$1</a>')}</p>` }).catch((e: Error) => ({ provider: null, messageId: null, file: '', error: e.message }));
        await this.messages?.log({ companyId: job.companyId, channel: 'EMAIL', recipient: job.contactEmail, templateId: null, subject, body: msg, status: r.provider ? 'SENT' : 'SKIPPED', error: 'error' in r ? (r.error as string) : r.provider ? null : 'Mail not configured', provider: r.provider ?? 'none' });
      }
      if (ch === 'SMS' && job.contactMobile && this.messages) {
        const dlt = process.env.JOB_SMS_DLT_TEMPLATE_ID || null;
        if (!dlt || !this.messages.sms.configured) {
          await this.messages.log({ companyId: job.companyId, channel: 'SMS', recipient: job.contactMobile, templateId: null, subject: null, body: msg, status: 'SKIPPED', error: dlt ? 'SMS provider not configured' : 'No registered SMS template for job messages (JOB_SMS_DLT_TEMPLATE_ID)', provider: this.messages.sms.name });
        } else {
          const r = await this.messages.sms.send({ to: job.contactMobile, text: msg, dltTemplateId: dlt }).then((x) => ({ ok: true as const, id: x.messageId, error: null }), (e: Error) => ({ ok: false as const, id: null, error: e.message }));
          await this.messages.log({ companyId: job.companyId, channel: 'SMS', recipient: job.contactMobile, templateId: null, subject: null, body: msg, status: r.ok ? 'SENT' : 'FAILED', error: r.error, provider: this.messages.sms.name, providerMessageId: r.id });
        }
      }
      if (ch === 'ARATTAI' && job.contactMobile && this.messages) {
        // Reuses the approved transactional (alert) template: alert / vehicle / time / details.
        const when = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: await this.tz(job.companyId) });
        const r = await this.messages.arattai
          .sendAlert(job.contactMobile, { alert: `${statusLabel(step)}: ${jobNumber(s.numberPrefix, job.number)}`, vehicle: staff?.name ?? company?.name ?? '', time: when, details: link ?? company?.name ?? '' })
          .then(() => ({ ok: true, error: null as string | null }), (e: Error) => ({ ok: false, error: e.message }));
        await this.messages.log({ companyId: job.companyId, channel: 'SMS', recipient: job.contactMobile, templateId: null, subject: null, body: msg, status: r.ok ? 'SENT' : 'FAILED', error: r.error, provider: 'arattai' });
      }
    }
  }

  private async ensureShareToken(job: FieldJob): Promise<string> {
    if (job.shareToken) return job.shareToken;
    const token = randomBytes(18).toString('base64url');
    await this.prisma.fieldJob.update({ where: { id: job.id }, data: { shareToken: token } });
    return token;
  }

  /** A live location link (the live share page) of the assignee towards the job, valid 4 hours. */
  private async trackingLink(job: FieldJob): Promise<string | null> {
    if (!job.assigneeId) return null;
    const token = randomBytes(24).toString('base64url');
    await this.prisma.liveShare.create({
      data: {
        tokenHash: tokenHash(token),
        companyId: job.companyId,
        objectId: job.assigneeId,
        createdById: null,
        note: `Job ${job.title}`.slice(0, 200),
        hours: TRACK_LINK_HOURS,
        expiresAt: new Date(Date.now() + TRACK_LINK_HOURS * 3_600_000),
        ...(job.lat !== null && job.lng !== null ? { destLat: job.lat, destLng: job.lng, destLabel: (job.address ?? job.title).slice(0, 200) } : {}),
      },
    });
    return `${this.webUrl}/share/${token}`;
  }

  /** Public page of a finished job: status and the rating form (no sign-in, the token is the key). */
  async publicJob(token: string): Promise<{ company: string; number: string; title: string; status: JobStatus; statusLabel: string; staff: string | null; completedAt: string | null; rating: number | null }> {
    const job = await this.prisma.fieldJob.findUnique({ where: { shareToken: token } });
    if (!job) throw new NotFoundException('Link not found');
    const [company, staff, s] = await Promise.all([
      this.prisma.company.findUnique({ where: { id: job.companyId }, select: { name: true } }),
      job.assigneeId ? this.prisma.trackedObject.findUnique({ where: { id: job.assigneeId }, select: { name: true } }) : null,
      this.settings(job.companyId),
    ]);
    return { company: company?.name ?? '', number: jobNumber(s.numberPrefix, job.number), title: job.title, status: job.status as JobStatus, statusLabel: statusLabel(job.status), staff: staff?.name ?? null, completedAt: job.completedAt?.toISOString() ?? null, rating: job.rating };
  }

  async rate(token: string, rating: number, note?: string): Promise<{ ok: true }> {
    const job = await this.prisma.fieldJob.findUnique({ where: { shareToken: token } });
    if (!job) throw new NotFoundException('Link not found');
    if (job.status !== 'COMPLETED') throw new ConflictException('The job is not completed yet');
    if (job.rating) throw new ConflictException('Thank you, your rating is already recorded');
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new BadRequestException('Choose 1 to 5 stars');
    await this.prisma.fieldJob.update({ where: { id: job.id }, data: { rating, ratingNote: text(note, 500) } });
    return { ok: true };
  }

  // ───────────── automatic arrival ─────────────

  /** Every minute: jobs on the way (or accepted) whose assignee is now inside the job's radius → ARRIVED. */
  async arrivalSweep(now = Date.now()): Promise<number> {
    if (this.redis) {
      const got = await this.redis.client.set('fieldjobs:arrival-lock', '1', 'PX', ARRIVE_EVERY_MS - 5_000, 'NX');
      if (!got) return 0;
    }
    const since = new Date(now - 2 * 86_400_000).toISOString().slice(0, 10);
    const jobs = await this.prisma.fieldJob.findMany({ where: { status: { in: ['ACCEPTED', 'ON_THE_WAY'] }, assigneeId: { not: null }, lat: { not: null }, lng: { not: null }, day: { gte: since } }, take: 5000 });
    if (!jobs.length) return 0;
    const off = new Set((await this.prisma.fieldJobSettings.findMany({ where: { companyId: { in: [...new Set(jobs.map((j) => j.companyId))] }, autoArrive: false }, select: { companyId: true } })).map((s) => s.companyId));
    const live = (await this.live?.read([...new Set(jobs.map((j) => j.assigneeId!))])) ?? new Map();
    let n = 0;
    for (const j of jobs) {
      if (off.has(j.companyId)) continue;
      const l = live.get(j.assigneeId!);
      if (!l || l.lat === null || l.lng === null) continue;
      const fix = Date.parse(l.fixTime ?? l.serverTime ?? '');
      if (!Number.isFinite(fix) || now - fix > ARRIVE_FIX_MAX_AGE_MS) continue;
      if (jobDistanceM({ lat: j.lat!, lng: j.lng! }, { lat: l.lat, lng: l.lng }) > j.radiusM) continue;
      try {
        await this.move(j, 'ARRIVED', { auto: true, note: 'Reached the job place (GPS)', lat: l.lat, lng: l.lng }, { arrivedDistM: Math.round(jobDistanceM({ lat: j.lat!, lng: j.lng! }, { lat: l.lat, lng: l.lng })) });
        n++;
      } catch {
        // changed meanwhile
      }
    }
    return n;
  }

  // ───────────── phone (Tracker app) ─────────────

  /** The staff phone's company and person when the company has field jobs (null otherwise). */
  async phoneContext(deviceId: string): Promise<Phone | null> {
    return this.phone(deviceId);
  }

  /** Expense claims work with either add-on: Field jobs, or Expense claims on its own. */
  async claimsPhoneContext(deviceId: string): Promise<Phone | null> {
    return this.phone(deviceId, 'claims');
  }

  private async phone(deviceId: string, need: 'jobs' | 'claims' = 'jobs'): Promise<Phone | null> {
    const d = await this.prisma.device.findUnique({
      where: { id: deviceId },
      select: { companyId: true, company: { select: { name: true, settings: true, isPlatform: true } }, assignments: { where: { toTime: null }, select: { object: { select: { id: true, name: true, branchId: true, type: true, isActive: true } } }, take: 1 } },
    });
    const o = d?.assignments[0]?.object;
    if (!d?.companyId || !d.company || !o || !o.isActive || o.type !== 'PERSON') return null;
    const f = companyFeatures(d.company);
    if (!f.includes('fieldJobs') && !(need === 'claims' && f.includes('expenseClaims'))) return null;
    const tz = await this.tz(d.companyId);
    const now = Date.now();
    return { companyId: d.companyId, companyName: d.company.name, objectId: o.id, name: o.name, branchId: o.branchId, deviceId, tz, day: localDayKey(now, tz), now, settings: await this.settings(d.companyId) };
  }

  private async requirePhone(deviceId: string): Promise<Phone> {
    const p = await this.phone(deviceId);
    if (!p) throw new ForbiddenException('Field jobs are not switched on for your company');
    return p;
  }

  async phoneJobs(deviceId: string, at?: { lat: number; lng: number } | null): Promise<PhoneJobsDto> {
    const p = await this.phone(deviceId);
    if (!p) return { enabled: false, staffCanCreate: false, staffCanReject: false, day: new Date().toISOString().slice(0, 10), jobs: [], types: [], customers: [] };
    const rows = await this.prisma.fieldJob.findMany({
      where: {
        assigneeId: p.objectId,
        OR: [{ status: { in: [...JOB_ACTIVE] }, day: { lte: addDays(p.day, 7) } }, { day: p.day }, { status: 'PENDING_APPROVAL', createdByObjectId: p.objectId }],
      },
      select: { id: true },
      orderBy: [{ day: 'asc' }, { windowFrom: 'asc' }, { number: 'asc' }],
      take: 100,
    });
    const jobs = await Promise.all(rows.map((r) => this.detail(p.companyId, r.id)));
    const rank = (j: JobDetailDto) => (JOB_ACTIVE.includes(j.status) ? 0 : j.status === 'PENDING_APPROVAL' ? 1 : 2);
    jobs.sort((a, b) => rank(a) - rank(b) || a.day.localeCompare(b.day) || (a.windowFrom ?? 9999) - (b.windowFrom ?? 9999));
    const [types, customers] = await Promise.all([
      this.types(p.companyId, true),
      p.settings.staffCanCreate ? this.prisma.fieldCustomer.findMany({ where: { companyId: p.companyId, isActive: true }, select: { id: true, name: true, address: true, lat: true, lng: true, mobile: true }, orderBy: { name: 'asc' }, take: 1000 }) : [],
    ]);
    const openJobs = jobs.filter((j) => JOB_ACTIVE.includes(j.status) && j.day <= p.day && j.lat !== null && j.lng !== null);
    const open = openJobs.map((j) => ({ id: j.id, lat: j.lat!, lng: j.lng! }));
    // The office planned the route (every open stop has an order): keep it; otherwise best order from where the phone is.
    const fixed = openJobs.length > 1 && openJobs.every((j) => j.routeSeq != null);
    let route: PhoneJobsDto['route'] = null;
    if (fixed) {
      const seq = [...openJobs].sort((a, b) => (a.routeSeq ?? 0) - (b.routeSeq ?? 0));
      const pts = [...(at ? [at] : []), ...seq.map((j) => ({ lat: j.lat!, lng: j.lng! }))];
      const km = pts.slice(1).reduce((n, x, i) => n + jobDistanceM(pts[i], x) / 1000, 0);
      route = { ids: seq.map((j) => j.id), km: Math.round(km * 10) / 10, fixed: true };
    } else if (at && open.length > 1) route = orderStops(at, open);
    const upi = p.settings.upiId ? { id: p.settings.upiId, name: p.settings.upiName ?? null } : null;
    return { enabled: true, staffCanCreate: p.settings.staffCanCreate, staffCanReject: p.settings.staffCanReject, failReasons: failReasonsOf(p.settings), day: p.day, jobs, types, customers, route, upi };
  }

  /** Past jobs: one month (newest first), or one customer's last 12 months when `customer` is given. */
  async phoneHistory(deviceId: string, month?: string, customer?: string): Promise<PhoneJobHistoryDto> {
    const p = await this.phone(deviceId);
    const m = month && /^\d{4}-\d{2}$/.test(month) ? month : (p?.day ?? new Date().toISOString()).slice(0, 7);
    const empty = { done: 0, notDone: 0, collected: 0, onTimePct: null, avgOnSiteMin: null };
    if (!p) return { enabled: false, month: m, customer: null, jobs: [], totals: empty };
    const who = (customer ?? '').trim().slice(0, 80) || null;
    const [y, mo] = p.day.slice(0, 7).split('-').map(Number);
    const yearAgo = `${new Date(Date.UTC(y, mo - 12, 1)).toISOString().slice(0, 7)}-01`;
    const rows = await this.prisma.fieldJob.findMany({
      where: {
        companyId: p.companyId,
        assigneeId: p.objectId,
        status: { in: ['COMPLETED', 'FAILED', 'CANCELLED'] },
        ...(who
          ? { day: { gte: yearAgo, lte: p.day }, OR: [{ customer: { name: { contains: who, mode: 'insensitive' } } }, { contactName: { contains: who, mode: 'insensitive' } }, { title: { contains: who, mode: 'insensitive' } }] }
          : { day: { gte: `${m}-01`, lte: `${m}-31` } }),
      },
      select: { id: true },
      orderBy: [{ day: 'desc' }, { completedAt: 'desc' }],
      take: 200,
    });
    const jobs = await Promise.all(rows.map((r) => this.detail(p.companyId, r.id)));
    const done = jobs.filter((j) => j.status === 'COMPLETED');
    const timed = done.filter((j) => j.windowFrom !== null);
    const onSite = done.map((j) => j.onSiteMin).filter((n): n is number => n !== null);
    return {
      enabled: true,
      month: m,
      customer: who,
      jobs,
      totals: {
        done: done.length,
        notDone: jobs.length - done.length,
        collected: Math.round(done.reduce((n, j) => n + (j.collected ?? 0), 0) * 100) / 100,
        onTimePct: timed.length ? Math.round((timed.filter((j) => !j.late).length / timed.length) * 100) : null,
        avgOnSiteMin: onSite.length ? Math.round(onSite.reduce((a, b) => a + b, 0) / onSite.length) : null,
      },
    };
  }

  private async phoneJob(p: Phone, id: string): Promise<FieldJob & { type: FieldJobType }> {
    const job = await this.prisma.fieldJob.findFirst({ where: { id, companyId: p.companyId, assigneeId: p.objectId }, include: { type: true } });
    if (!job) throw new NotFoundException('Job not found');
    return job;
  }

  /** Staff create a job (walk-in visit): waits for the admin's approval. */
  async phoneCreate(deviceId: string, b: JobBody & { note?: string | null }): Promise<PhoneJobsDto> {
    const p = await this.requirePhone(deviceId);
    if (!p.settings.staffCanCreate) throw new ForbiddenException('Your company does not allow creating jobs on the phone');
    const { data } = await this.jobData(p.companyId, { ...b, day: b.day || p.day }, p.tz);
    const row = await this.prisma.$transaction(async (tx) => {
      const number = await this.nextNumber(tx, p.companyId);
      return tx.fieldJob.create({ data: { ...data, companyId: p.companyId, number, status: 'PENDING_APPROVAL', assigneeId: p.objectId, createdByObjectId: p.objectId, branchId: data.branchId ?? p.branchId, note: text(b.note, JOB_NOTE_MAX), events: { create: { status: 'PENDING_APPROVAL', byObjectId: p.objectId } } } });
    });
    const person = await this.person(p.companyId, p.objectId);
    await this.attendance.raiseFor(p.companyId, person, 'FIELD_JOB', `Created a job for approval: ${row.title}${row.address ? ` at ${row.address}` : ''}`).catch(() => undefined);
    return this.phoneJobs(deviceId);
  }

  /** The big button: accept / start travel / arrived / start work / complete / could not complete / hand back. */
  async phoneStatus(deviceId: string, id: string, b: { status: JobStatus; note?: string | null; lat?: number | null; lng?: number | null; answers?: Record<string, unknown>; at?: string | null; retryDay?: string | null }): Promise<JobDetailDto> {
    const p = await this.requirePhone(deviceId);
    const job = await this.phoneJob(p, id);
    const from = job.status as JobStatus;
    const to = b.status;
    if (!canMove(from, to, 'phone')) throw new ConflictException(`This job is ${statusLabel(from).toLowerCase()}`);
    if (to === 'REJECTED' && !p.settings.staffCanReject) throw new ForbiddenException('Your company does not allow handing jobs back');
    const note = text(b.note, JOB_NOTE_MAX);
    if ((to === 'FAILED' || to === 'REJECTED') && !note) throw new BadRequestException('Tell your office why');
    const extra: Prisma.FieldJobUpdateInput = {};
    // "Come another day": keep the day the customer asked for (tomorrow up to 60 days ahead) for the office.
    if (to === 'FAILED' && b.retryDay && isDayKey(b.retryDay) && b.retryDay > p.day && b.retryDay <= addDays(p.day, 60)) extra.retryDay = b.retryDay;
    const rules = proofOf(job.type.proof);
    // Place check: how far the phone is from the job pin when it says Arrived / Working / Completed.
    const distM = job.lat !== null && job.lng !== null && b.lat != null && b.lng != null ? Math.round(jobDistanceM({ lat: job.lat, lng: job.lng }, { lat: b.lat, lng: b.lng })) : null;
    const away = rules.placeCheck !== 'OFF' && distM !== null && distM > jobPlaceRadiusM(job.radiusM);
    if (away && rules.placeCheck === 'BLOCK' && AT_PLACE_STEPS.includes(to)) throw new BadRequestException(`You are ${distanceText(distM)} from the job place. Go to the job place first`);
    if (to === 'ARRIVED') extra.arrivedDistM = distM;
    if (to === 'COMPLETED') {
      const { answers, error } = cleanJobAnswers(fieldsOf(job.type.fields), { ...((job.answers as Record<string, unknown>) ?? {}), ...(b.answers ?? {}) }, true);
      if (error) throw new BadRequestException(error);
      const counts = (await this.photoCounts([job.id])).get(job.id) ?? { photos: 0, signature: false };
      const missing = missingProof(rules, { photos: counts.photos, note: !!(note ?? job.note), signature: counts.signature, otp: !!job.otpVerifiedAt, onSite: distM === null ? null : !away });
      if (missing.length) throw new BadRequestException(`Before completing, add ${missing.join(', ')}`);
      extra.answers = answers as Prisma.InputJsonValue;
      if (note) extra.note = note;
      if (!job.arrivedAt) {
        extra.arrivedAt = new Date();
        extra.arrivedDistM = distM;
      }
      extra.completedDistM = distM;
    } else if (b.answers) {
      const { answers } = cleanJobAnswers(fieldsOf(job.type.fields), { ...((job.answers as Record<string, unknown>) ?? {}), ...b.answers }, false);
      extra.answers = answers as Prisma.InputJsonValue;
    }
    // A step saved on the phone without signal keeps its own time (up to 2 days back, never in the future).
    const at = b.at && Number.isFinite(Date.parse(b.at)) ? new Date(Math.min(Date.now(), Math.max(Date.parse(b.at), Date.now() - 2 * 86_400_000, job.updatedAt.getTime()))) : null;
    await this.move(job, to, { byObjectId: p.objectId, note: to === 'COMPLETED' ? null : note, lat: b.lat ?? null, lng: b.lng ?? null, at }, extra);
    if (away && (to === 'COMPLETED' || to === 'ARRIVED')) {
      const person = await this.person(p.companyId, p.objectId).catch(() => null);
      if (person) await this.attendance.raiseFor(p.companyId, person, 'FIELD_JOB', `${to === 'COMPLETED' ? 'Completed' : 'Marked arrived at'} ${job.title} ${distanceText(distM!)} away from the job place`).catch(() => undefined);
    }
    return this.detail(p.companyId, id);
  }

  /** Saves form answers / note without changing the status (drafts while working). */
  async phoneSave(deviceId: string, id: string, b: { note?: string | null; answers?: Record<string, unknown>; collected?: number | null; collectMethod?: string | null; collectRef?: string | null; orderItems?: unknown }): Promise<JobDetailDto> {
    const p = await this.requirePhone(deviceId);
    const job = await this.phoneJob(p, id);
    if (JOB_CLOSED.includes(job.status as JobStatus)) throw new ConflictException('This job is closed');
    const { answers } = cleanJobAnswers(fieldsOf(job.type.fields), { ...((job.answers as Record<string, unknown>) ?? {}), ...(b.answers ?? {}) }, false);
    await this.prisma.fieldJob.update({ where: { id }, data: { answers: answers as Prisma.InputJsonValue, ...(b.note !== undefined ? { note: text(b.note, JOB_NOTE_MAX) } : {}), ...moneyData(b) } });
    return this.detail(p.companyId, id);
  }

  /** Proof photo or the customer's signature (PNG / JPEG from the phone). */
  async phonePhoto(deviceId: string, id: string, file: { buffer: Buffer } | undefined, kind: 'PHOTO' | 'SIGNATURE', pos: { lat?: number | null; lng?: number | null }): Promise<JobDetailDto> {
    const p = await this.requirePhone(deviceId);
    const job = await this.phoneJob(p, id);
    if (JOB_CLOSED.includes(job.status as JobStatus)) throw new ConflictException('This job is closed');
    if (!file?.buffer?.length) throw new BadRequestException('No photo received');
    if (file.buffer.length > 12 * 1024 * 1024) throw new BadRequestException('The photo is too large');
    const existing = await this.prisma.fieldJobPhoto.findMany({ where: { jobId: id }, select: { id: true, kind: true, path: true, thumbPath: true } });
    if (kind === 'PHOTO' && existing.filter((x) => x.kind === 'PHOTO').length >= JOB_PHOTOS_MAX) throw new BadRequestException(`${JOB_PHOTOS_MAX} photos at most`);
    let full: { data: Buffer; info: { width: number; height: number } };
    let thumb: Buffer;
    try {
      const src = sharp(file.buffer, { failOn: 'error', limitInputPixels: 50_000_000 }).rotate().flatten({ background: '#ffffff' });
      full = await src.clone().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80, mozjpeg: true }).toBuffer({ resolveWithObject: true });
      thumb = await sharp(full.data).resize({ width: 320, height: 320, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 72 }).toBuffer();
    } catch {
      throw new BadRequestException('Not a valid image');
    }
    const photoId = randomUUID();
    const dir = join(FIELD_JOBS_DIR, p.companyId, id);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${photoId}.jpg`), full.data);
    await writeFile(join(dir, `${photoId}-t.jpg`), thumb);
    if (kind === 'SIGNATURE') {
      // One signature per job: a new one replaces the old.
      for (const old of existing.filter((x) => x.kind === 'SIGNATURE')) {
        await this.prisma.fieldJobPhoto.delete({ where: { id: old.id } });
        await rm(join(FIELD_JOBS_DIR, old.path), { force: true }).catch(() => undefined);
        await rm(join(FIELD_JOBS_DIR, old.thumbPath), { force: true }).catch(() => undefined);
      }
    }
    const ok = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
    await this.prisma.fieldJobPhoto.create({ data: { id: photoId, jobId: id, kind, path: join(p.companyId, id, `${photoId}.jpg`), thumbPath: join(p.companyId, id, `${photoId}-t.jpg`), width: full.info.width, height: full.info.height, lat: ok(pos.lat) ? pos.lat! : null, lng: ok(pos.lng) ? pos.lng! : null } });
    return this.detail(p.companyId, id);
  }

  async phonePhotoRemove(deviceId: string, id: string, photoId: string): Promise<JobDetailDto> {
    const p = await this.requirePhone(deviceId);
    const job = await this.phoneJob(p, id);
    if (JOB_CLOSED.includes(job.status as JobStatus)) throw new ConflictException('This job is closed');
    const ph = await this.prisma.fieldJobPhoto.findFirst({ where: { id: photoId, jobId: id } });
    if (!ph) throw new NotFoundException('Photo not found');
    await this.prisma.fieldJobPhoto.delete({ where: { id: photoId } });
    await rm(join(FIELD_JOBS_DIR, ph.path), { force: true }).catch(() => undefined);
    await rm(join(FIELD_JOBS_DIR, ph.thumbPath), { force: true }).catch(() => undefined);
    return this.detail(p.companyId, id);
  }

  /** Sends the customer a 6-digit code (SMS / Arattai); staff type it to prove they were there. */
  async phoneSendOtp(deviceId: string, id: string): Promise<{ sent: boolean; to: string | null; expiresAt: string }> {
    const p = await this.requirePhone(deviceId);
    const job = await this.phoneJob(p, id);
    if (!job.contactMobile) throw new BadRequestException('The job has no customer mobile number');
    if (JOB_CLOSED.includes(job.status as JobStatus)) throw new ConflictException('This job is closed');
    if (job.otpExpiresAt && job.otpExpiresAt.getTime() - OTP_TTL_MS > Date.now() - 60_000) throw new ConflictException('A code was sent less than a minute ago');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(Date.now() + OTP_TTL_MS);
    await this.prisma.fieldJob.update({ where: { id }, data: { otpHash: hashOtp(id, code), otpExpiresAt: expiresAt, otpTries: 0 } });
    let sent = false;
    if (this.messages) {
      sent = await this.messages.sendArattaiOtp(p.companyId, job.contactMobile, code, OTP_TTL_MS / 60_000).catch(() => false);
      if (!sent && this.messages.sms.configured) {
        const r = await this.messages.render(p.companyId, 'SYSTEM_OTP', 'SMS', { code, expires_min: OTP_TTL_MS / 60_000 }).catch(() => null);
        if (r) {
          sent = await this.messages.sms.send({ to: job.contactMobile, text: r.text, dltTemplateId: r.dltTemplateId ?? null, variables: [code] }).then(() => true, () => false);
          await this.messages.log({ companyId: p.companyId, channel: 'SMS', recipient: job.contactMobile, templateId: r.templateId, subject: null, body: r.text, status: sent ? 'SENT' : 'FAILED', provider: this.messages.sms.name, secrets: [code] });
        }
      }
    }
    if (!sent) this.logger.warn(`Customer code for job ${id} could not be sent`);
    return { sent, to: job.contactMobile.replace(/^(\+91)?(\d{2})\d{6}(\d{2})$/, '$2••••••$3'), expiresAt: expiresAt.toISOString() };
  }

  async phoneVerifyOtp(deviceId: string, id: string, code: string): Promise<JobDetailDto> {
    const p = await this.requirePhone(deviceId);
    const job = await this.phoneJob(p, id);
    if (!job.otpHash || !job.otpExpiresAt || job.otpExpiresAt.getTime() < Date.now()) throw new BadRequestException('The code expired; send a new one');
    if (job.otpTries >= OTP_MAX_TRIES) throw new BadRequestException('Too many wrong codes; send a new one');
    if (hashOtp(id, (code ?? '').trim()) !== job.otpHash) {
      await this.prisma.fieldJob.update({ where: { id }, data: { otpTries: { increment: 1 } } });
      throw new BadRequestException('Wrong code');
    }
    await this.prisma.fieldJob.update({ where: { id }, data: { otpVerifiedAt: new Date(), otpHash: null } });
    return this.detail(p.companyId, id);
  }

  // ───────────── photos (web / phone) ─────────────

  async photoFile(companyId: string, jobId: string, photoId: string, thumb: boolean): Promise<StreamableFile> {
    const ph = await this.prisma.fieldJobPhoto.findFirst({ where: { id: photoId, jobId, job: { companyId } } });
    if (!ph) throw new NotFoundException('Photo not found');
    return new StreamableFile(createReadStream(join(FIELD_JOBS_DIR, thumb ? ph.thumbPath : ph.path)), { type: 'image/jpeg', disposition: 'inline' });
  }

  /** Service report PDF of a job the admin can see. */
  async reportFor(ctx: AuthContext, id: string): Promise<{ file: Buffer; name: string }> {
    const ok = await this.prisma.fieldJob.findFirst({ where: { AND: [this.scopeWhere(ctx), { id }] }, select: { id: true } });
    if (!ok) throw new NotFoundException('Job not found');
    return this.report(ctx.companyId, id);
  }

  /** Service report from the customer's link (completed jobs only). */
  async publicReport(token: string): Promise<{ file: Buffer; name: string }> {
    const job = await this.prisma.fieldJob.findUnique({ where: { shareToken: token }, select: { id: true, companyId: true, status: true } });
    if (!job) throw new NotFoundException('Link not found');
    if (job.status !== 'COMPLETED') throw new ConflictException('The job is not completed yet');
    return this.report(job.companyId, job.id);
  }

  private async report(companyId: string, id: string): Promise<{ file: Buffer; name: string }> {
    const [d, tz, company, rows] = await Promise.all([
      this.detail(companyId, id),
      this.tz(companyId),
      this.prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
      this.prisma.fieldJobPhoto.findMany({ where: { jobId: id }, orderBy: { takenAt: 'asc' }, select: { kind: true, path: true, takenAt: true } }),
    ]);
    const images: ReportImage[] = [];
    for (const r of rows.filter((x) => x.kind === 'SIGNATURE').concat(rows.filter((x) => x.kind === 'PHOTO').slice(0, 9))) {
      try {
        const jpeg = await sharp(join(FIELD_JOBS_DIR, r.path)).resize({ width: 700, height: 700, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer();
        images.push({ kind: r.kind as ReportImage['kind'], jpeg, takenAt: r.takenAt.toISOString() });
      } catch {
        // a missing file leaves the photo out
      }
    }
    const file = await renderJobReport(d, company?.name ?? '', tz, images);
    return { file, name: `Service-report-${d.number.replace(/[^A-Za-z0-9-]/g, '')}.pdf` };
  }

  async photoFileFor(ctx: AuthContext, jobId: string, photoId: string, thumb: boolean): Promise<StreamableFile> {
    const ok = await this.prisma.fieldJob.findFirst({ where: { AND: [this.scopeWhere(ctx), { id: jobId }] }, select: { id: true } });
    if (!ok) throw new NotFoundException('Job not found');
    return this.photoFile(ctx.companyId, jobId, photoId, thumb);
  }

  async phonePhotoFile(deviceId: string, jobId: string, photoId: string, thumb: boolean): Promise<StreamableFile> {
    const p = await this.requirePhone(deviceId);
    await this.phoneJob(p, jobId);
    return this.photoFile(p.companyId, jobId, photoId, thumb);
  }

  // ───────────── recurring jobs (AMC / regular visits) ─────────────

  async plans(ctx: AuthContext): Promise<JobPlanDto[]> {
    const rows = await this.prisma.fieldJobPlan.findMany({ where: { companyId: ctx.companyId }, orderBy: [{ isActive: 'desc' }, { nextDay: 'asc' }], take: 2000 });
    const tpl = rows.map((r) => r.template as Record<string, string | null>);
    const ids = (k: string) => [...new Set(tpl.map((t) => t[k]).filter((x): x is string => !!x))];
    const [types, customers, people] = await Promise.all([
      this.prisma.fieldJobType.findMany({ where: { id: { in: ids('typeId') } }, select: { id: true, name: true } }),
      this.prisma.fieldCustomer.findMany({ where: { id: { in: ids('customerId') } }, select: { id: true, name: true } }),
      this.prisma.trackedObject.findMany({ where: { id: { in: ids('assigneeId') } }, select: { id: true, name: true } }),
    ]);
    const name = (list: { id: string; name: string }[], id: string | null | undefined) => (id ? (list.find((x) => x.id === id)?.name ?? null) : null);
    return rows.map((r, i) => ({
      id: r.id,
      name: r.name,
      every: r.every as JobPlanEvery,
      startDay: r.startDay,
      endDay: r.endDay,
      nextDay: r.nextDay,
      jobsCreated: r.jobsCreated,
      isActive: r.isActive,
      title: tpl[i].title ?? r.name,
      typeName: name(types, tpl[i].typeId),
      customerName: name(customers, tpl[i].customerId),
      assigneeId: tpl[i].assigneeId ?? null,
      assigneeName: name(people, tpl[i].assigneeId),
      finished: !!r.endDay && r.nextDay > r.endDay,
    }));
  }

  /** "Make it recurring": copies the job's details into a plan; the first new job is on startDay. */
  async createPlan(ctx: AuthContext, jobId: string, b: { every: JobPlanEvery; startDay: string; endDay?: string | null; name?: string | null }): Promise<JobPlanDto[]> {
    const job = await this.prisma.fieldJob.findFirst({ where: { AND: [this.scopeWhere(ctx), { id: jobId }] } });
    if (!job) throw new NotFoundException('Job not found');
    if (!JOB_PLAN_EVERY.includes(b.every)) throw new BadRequestException('Choose how often');
    if (!isDayKey(b.startDay)) throw new BadRequestException('Choose the first date');
    if (b.endDay && (!isDayKey(b.endDay) || b.endDay < b.startDay)) throw new BadRequestException('The end date must be after the first date');
    const template = { typeId: job.typeId, title: job.title, description: job.description, priority: job.priority, customerId: job.customerId, contactName: job.contactName, contactMobile: job.contactMobile, contactEmail: job.contactEmail, address: job.address, lat: job.lat, lng: job.lng, radiusM: job.radiusM, windowFrom: job.windowFrom, windowTo: job.windowTo, assigneeId: job.assigneeId, branchId: job.branchId };
    const plan = await this.prisma.fieldJobPlan.create({ data: { companyId: ctx.companyId, sourceJobId: job.id, name: text(b.name, 120) ?? job.title, template: template as Prisma.InputJsonValue, every: b.every, startDay: b.startDay, endDay: b.endDay || null, nextDay: b.startDay, createdById: ctx.userId } });
    await this.audit.record(ctx, { action: 'CREATE', entity: 'FieldJobPlan', entityId: plan.id, after: { name: plan.name, every: plan.every, startDay: plan.startDay, endDay: plan.endDay } });
    await this.runPlan(plan.id).catch((e: Error) => this.logger.warn(`Plan ${plan.id}: ${e.message}`));
    return this.plans(ctx);
  }

  async updatePlan(ctx: AuthContext, id: string, b: { isActive?: boolean; endDay?: string | null; assigneeId?: string | null; name?: string | null }): Promise<JobPlanDto[]> {
    const plan = await this.prisma.fieldJobPlan.findFirst({ where: { id, companyId: ctx.companyId } });
    if (!plan) throw new NotFoundException('Recurring job not found');
    const data: Prisma.FieldJobPlanUpdateInput = {};
    if (b.isActive !== undefined) data.isActive = b.isActive;
    if (b.name !== undefined) data.name = text(b.name, 120) ?? plan.name;
    if (b.endDay !== undefined) {
      if (b.endDay && (!isDayKey(b.endDay) || b.endDay < plan.startDay)) throw new BadRequestException('The end date must be after the first date');
      data.endDay = b.endDay || null;
    }
    if (b.assigneeId !== undefined) {
      const who = b.assigneeId ? await this.person(ctx.companyId, b.assigneeId) : null;
      data.template = { ...(plan.template as Record<string, unknown>), assigneeId: who?.id ?? null } as Prisma.InputJsonValue;
    }
    await this.prisma.fieldJobPlan.update({ where: { id }, data });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'FieldJobPlan', entityId: id, after: { ...b } });
    return this.plans(ctx);
  }

  /** Stops the plan; jobs it already made stay. */
  async deletePlan(ctx: AuthContext, id: string): Promise<JobPlanDto[]> {
    const plan = await this.prisma.fieldJobPlan.findFirst({ where: { id, companyId: ctx.companyId } });
    if (!plan) throw new NotFoundException('Recurring job not found');
    await this.prisma.fieldJobPlan.delete({ where: { id } });
    await this.audit.record(ctx, { action: 'DELETE', entity: 'FieldJobPlan', entityId: id, before: { name: plan.name, every: plan.every } });
    return this.plans(ctx);
  }

  /** Hourly: makes the jobs of active plans that fall within the next JOB_PLAN_AHEAD_DAYS days. */
  async planSweep(): Promise<number> {
    if (this.redis) {
      const got = await this.redis.client.set('fieldjobs:plan-lock', '1', 'PX', PLAN_EVERY_MS - 60_000, 'NX');
      if (!got) return 0;
    }
    const horizon = addDays(new Date().toISOString().slice(0, 10), JOB_PLAN_AHEAD_DAYS + 1);
    const due = await this.prisma.fieldJobPlan.findMany({ where: { isActive: true, nextDay: { lte: horizon } }, select: { id: true }, take: 2000 });
    let n = 0;
    for (const p of due) n += await this.runPlan(p.id).catch((e: Error) => (this.logger.warn(`Plan ${p.id}: ${e.message}`), 0));
    return n;
  }

  private async runPlan(id: string): Promise<number> {
    const plan = await this.prisma.fieldJobPlan.findUnique({ where: { id } });
    if (!plan || !plan.isActive) return 0;
    const tz = await this.tz(plan.companyId);
    const last = addDays(localDayKey(Date.now(), tz), JOB_PLAN_AHEAD_DAYS);
    const tpl = plan.template as Record<string, unknown>;
    let k = plan.jobsCreated;
    let day = plan.nextDay;
    let made = 0;
    while (day <= last && (!plan.endDay || day <= plan.endDay) && made < 12) {
      const type = await this.prisma.fieldJobType.findFirst({ where: { id: String(tpl.typeId), companyId: plan.companyId }, select: { id: true } });
      if (!type) {
        await this.prisma.fieldJobPlan.update({ where: { id }, data: { isActive: false } });
        this.logger.warn(`Plan ${id} paused: its job type was removed`);
        return made;
      }
      const assigneeId = typeof tpl.assigneeId === 'string' && (await this.prisma.trackedObject.findFirst({ where: { id: tpl.assigneeId, companyId: plan.companyId, isActive: true }, select: { id: true } })) ? tpl.assigneeId : null;
      const status: JobStatus = assigneeId ? 'ASSIGNED' : 'UNASSIGNED';
      const nextK = k + 1;
      const nextDay = planOccurrence(plan.startDay, plan.every as JobPlanEvery, nextK);
      const row = await this.prisma.$transaction(async (tx) => {
        // Claim this occurrence first so two servers never make it twice.
        const claimed = await tx.fieldJobPlan.updateMany({ where: { id, jobsCreated: k }, data: { jobsCreated: nextK, nextDay } });
        if (!claimed.count) return null;
        const number = await this.nextNumber(tx, plan.companyId);
        const s = (key: string) => (typeof tpl[key] === 'string' ? (tpl[key] as string) : null);
        const num = (key: string) => (typeof tpl[key] === 'number' ? (tpl[key] as number) : null);
        return tx.fieldJob.create({
          data: { companyId: plan.companyId, branchId: s('branchId'), number, typeId: type.id, customerId: s('customerId'), title: s('title') ?? plan.name, description: s('description'), priority: s('priority') ?? 'NORMAL', contactName: s('contactName'), contactMobile: s('contactMobile'), contactEmail: s('contactEmail'), address: s('address'), lat: num('lat'), lng: num('lng'), radiusM: num('radiusM') ?? JOB_RADIUS_DEFAULT_M, day, windowFrom: num('windowFrom'), windowTo: num('windowTo'), assigneeId, planId: id, status, events: { create: { status, auto: true, note: `Recurring: ${plan.name}` } } },
        });
      });
      if (!row) return made;
      if (assigneeId) await this.afterStatus(row.id, 'ASSIGNED').catch(() => undefined);
      made++;
      k = nextK;
      day = nextDay;
    }
    return made;
  }

  // ───────────── reports ─────────────

  /** Per staff member over a period: assigned, completed, could not, late, avg on site, km, rating. */
  async summary(ctx: AuthContext, from: string, to: string): Promise<{ rows: { objectId: string | null; name: string; total: number; completed: number; failed: number; open: number; late: number; avgOnSiteMin: number | null; travelKm: number; avgRating: number | null; onTimePct: number | null; donePct: number | null; perDay: number | null; away: number; tooFast: number; collected: number; orders: number }[] }> {
    if (!isDayKey(from) || !isDayKey(to) || to < from) throw new BadRequestException('Choose a valid period');
    const rows = await this.prisma.fieldJob.findMany({ where: { AND: [this.scopeWhere(ctx), { day: { gte: from, lte: to } }, { status: { notIn: ['CANCELLED', 'REJECTED', 'PENDING_APPROVAL'] } }] }, include: { type: true, customer: { select: { name: true } } }, take: 50_000 });
    const dtos = await this.dtos(ctx.companyId, rows);
    const by = new Map<string, JobDto[]>();
    for (const d of dtos) by.set(d.assigneeId ?? '', [...(by.get(d.assigneeId ?? '') ?? []), d]);
    return {
      rows: [...by.entries()]
        .map(([id, list]) => {
          const onSite = list.map((j) => j.onSiteMin).filter((x): x is number => x !== null);
          const rated = list.map((j) => j.rating).filter((x): x is number => x !== null);
          return {
            objectId: id || null,
            name: list[0].assigneeName ?? 'Not assigned',
            total: list.length,
            completed: list.filter((j) => j.status === 'COMPLETED').length,
            failed: list.filter((j) => j.status === 'FAILED').length,
            open: list.filter((j) => JOB_ACTIVE.includes(j.status) || j.status === 'UNASSIGNED').length,
            late: list.filter((j) => j.late && j.status === 'COMPLETED').length,
            avgOnSiteMin: onSite.length ? Math.round(onSite.reduce((a, b) => a + b, 0) / onSite.length) : null,
            travelKm: Math.round(list.reduce((a, j) => a + (j.travelKm ?? 0), 0) * 10) / 10,
            avgRating: rated.length ? Math.round((rated.reduce((a, b) => a + b, 0) / rated.length) * 10) / 10 : null,
            ...scorecard(list),
            collected: Math.round(list.reduce((a, j) => a + (j.collected ?? 0), 0) * 100) / 100,
            orders: Math.round(list.reduce((a, j) => a + j.orderItems.reduce((n, x) => n + x.qty * x.rate, 0), 0) * 100) / 100,
          };
        })
        .sort((a, b) => b.total - a.total),
    };
  }

  /** Window label for messages / PDFs. */
  static windowLabel(j: Pick<JobDto, 'windowFrom' | 'windowTo'>): string {
    if (j.windowFrom === null && j.windowTo === null) return 'Any time';
    return `${j.windowFrom !== null ? hhmm(j.windowFrom) : '—'}–${j.windowTo !== null ? hhmm(j.windowTo) : '—'}`;
  }
}

/** Staff scorecard figures for a list of one person's jobs. */
function scorecard(list: JobDto[]): { onTimePct: number | null; donePct: number | null; perDay: number | null; away: number; tooFast: number } {
  const done = list.filter((j) => j.status === 'COMPLETED');
  const closed = list.filter((j) => j.status === 'COMPLETED' || j.status === 'FAILED');
  const days = new Set(done.map((j) => j.day)).size;
  const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : null);
  return {
    onTimePct: pct(done.filter((j) => !j.late).length, done.length),
    donePct: pct(done.length, closed.length),
    perDay: days ? Math.round((done.length / days) * 10) / 10 : null,
    away: list.filter((j) => j.awayFromPlace).length,
    tooFast: list.filter((j) => j.doneTooFast).length,
  };
}

/** Steps that say "I am at the job place": checked against the job circle. */
const AT_PLACE_STEPS: JobStatus[] = ['ARRIVED', 'IN_PROGRESS', 'COMPLETED'];

function distanceText(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`;
}

/** Completed (or, while open, arrived) outside the job circle, unless the job type does not check the place. */
function isAway(r: JobRow): boolean {
  if (proofOf(r.type.proof).placeCheck === 'OFF') return false;
  const d = r.completedDistM ?? (r.completedAt ? null : r.arrivedDistM);
  return d !== null && d > jobPlaceRadiusM(r.radiusM);
}

/** Money collected and order lines from the phone → FieldJob columns (only the keys that were sent). */
function moneyData(b: { collected?: number | null; collectMethod?: string | null; collectRef?: string | null; orderItems?: unknown }): Prisma.FieldJobUpdateInput {
  const out: Prisma.FieldJobUpdateInput = {};
  if (b.collected !== undefined) {
    if (b.collected !== null && (!Number.isFinite(b.collected) || b.collected < 0 || b.collected > 10_000_000)) throw new BadRequestException('Enter a valid amount');
    out.collectedPaise = b.collected === null || b.collected === 0 ? null : Math.round(b.collected * 100);
  }
  if (b.collectMethod !== undefined) out.collectMethod = b.collectMethod && (COLLECT_METHODS as readonly string[]).includes(b.collectMethod) ? b.collectMethod : null;
  if (b.collectRef !== undefined) out.collectRef = text(b.collectRef, 60);
  if (b.orderItems !== undefined) {
    const list = Array.isArray(b.orderItems) ? b.orderItems : [];
    if (list.length > JOB_ORDER_MAX_ITEMS) throw new BadRequestException(`${JOB_ORDER_MAX_ITEMS} order lines at most`);
    const items: JobOrderItem[] = [];
    for (const x of list as Record<string, unknown>[]) {
      const name = text(typeof x?.name === 'string' ? x.name : null, 120);
      const qty = Number(x?.qty);
      const rate = Number(x?.rate ?? 0);
      if (!name) continue;
      if (!Number.isFinite(qty) || qty <= 0 || qty > 1_000_000 || !Number.isFinite(rate) || rate < 0 || rate > 10_000_000) throw new BadRequestException(`Check the quantity and rate of ${name}`);
      items.push({ name, qty: Math.round(qty * 1000) / 1000, rate: Math.round(rate * 100) / 100 });
    }
    out.orderItems = items.length ? (items as unknown as Prisma.InputJsonValue) : Prisma.DbNull;
  }
  return out;
}
