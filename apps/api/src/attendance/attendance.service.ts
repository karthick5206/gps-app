import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional, StreamableFile } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Prisma } from '@prisma/client';
import {
  attendanceOf,
  type CheckInProof,
  type EarlyWorkRule,
  EARLY_GRACE_MIN,
  type AttendanceMode,
  type AttendanceModeOverride,
  AUTO_CHECKOUT_MIN,
  modeOf,
  PUNCH_MODES,
  type Visit,
  trackingWindowFor,
  daysBetween,
  ATTENDANCE_SELFIE_KEEP_DAYS,
  attendanceSettingsError,
  DEFAULT_ATTENDANCE,
  DEFAULT_REQUEST_POLICY,
  halfShift,
  requestDaysLabel,
  requestPolicyError,
  shiftWithPermissions,
  type AttendanceRequestPolicy,
  type AttendanceRowLeave,
  type LeaveHalf,
  phoneAttention,
  shiftOf,
  type WorkWindow,
  signalGaps,
  siteCountsFor,
  type AttendanceDayDto,
  type AttendanceFix,
  type AttendanceOverride,
  type AttendanceRowDto,
  type AttendanceSettingsDto,
  type AttendanceShiftDto,
  type AttendanceStatus,
  type AttendanceWindow,
  type OutingKind,
  type PhoneAttendanceDto,
  type PhoneAttendanceMonthDto,
  type PhoneAttention,
  type TimeSpan,
  REQUEST_KIND_LABELS,
  holidayError,
  type AttendanceRequestKind,
  type CompanyHolidayDto,
  type GeofenceGeometry,
  type PhoneHolidaysDto, type IdentityCheck, type FaceAction, type PlaceProof, type OfficeWifi, type OffsiteCheckIn, type PunchVia, type OffsiteStatus, type FaceStatus, type TodayCardDto, wifiNameKey, effectiveIdentityCheck } from '@veetracer/shared';
import { buildTodayCard } from './today-card';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { allCompaniesOr, objectScopeWhere } from '../access/access-rules';
import { AuthContext } from '../access/auth-context';
import { NOTIFY_STREAM_MAXLEN } from '../alerts/alert-dto';
import { GEOFENCE_BUFFER_M, signedDistanceM } from '../alerts/logic/geofence-geometry';
import { AuditService } from '../audit/audit.service';
import { GeocodingService } from '../geocoding/geocoding.service';
import { PrismaService } from '../prisma/prisma.service';
import { pendingToDto } from '../processor/rules/rules-engine';
import { RedisKeys } from '../redis/keys';
import { RedisService } from '../redis/redis.service';
import { addDays, isDayKey, localDayKey, localMidnight, localParts, zonedTimeToUtc } from '../summarizer/tz';
import { APP_ROOT } from '../config/env';
import { companyFeatures } from '../common/company-features';
import { stampSelfie } from './selfie-stamp';
import QRCode from 'qrcode';
import { faceTicketCheck, qrCheck, qrCodeFor } from './checkin-codes';

const JOB_LOCK = 'vt:attendance:lock';
const RELEASE_LOCK = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`;
const MAX_TIMESHEET_DAYS = 62;
/** One person's timesheet (Employee insights: period, previous period, 12-month trend). Past days come from saved rows. */
const MAX_PERSON_DAYS = 366;
/** Finished days are saved hourly and refreshed this long, so phones that upload late are still counted. */
const SAVE_DAYS_BACK = 3;
const ALERT_CLAIM_SEC = 2 * 86_400;

const SELFIE_DIR = join(APP_ROOT, 'var', 'selfies');
/** Face registration photos and the face photos taken at Check In. */
export const FACES_DIR = join(APP_ROOT, 'var', 'faces');

/** A Check In / Out press from the Tracker. */
export interface PhonePunchInput {
  kind: 'IN' | 'OUT';
  lat?: number | null;
  lng?: number | null;
  accuracyM?: number | null;
  /** The Wi-Fi the phone is connected to (name / SSID). */
  wifi?: string | null;
  /** The office QR code the phone scanned. */
  qr?: string | null;
  /** Reason, to send a Check In away from the work site for approval. */
  offsiteNote?: string | null;
  /** From POST attendance/face-check just before (FACE / BOTH). */
  faceTicket?: string | null;
}
const SELFIE_MAX_BYTES = 8 * 1024 * 1024;
/** 10 s from a phone at medium quality is 2–8 MB; the limit leaves room for phones that record sharper. */
const VIDEO_MAX_BYTES = 30 * 1024 * 1024;
/** MP4 / 3GP / MOV all start with an ISO "ftyp" box. */
const VIDEO_TYPES: Record<string, string> = { 'video/mp4': 'mp4', 'video/3gpp': '3gp', 'video/quicktime': 'mov' };
const isIsoVideo = (b: Buffer) => b.length > 12 && b.toString('latin1', 4, 8) === 'ftyp';
const SELFIE_TYPES: Record<string, { ext: string; sig: (b: Buffer) => boolean }> = {
  'image/jpeg': { ext: 'jpg', sig: (b) => b[0] === 0xff && b[1] === 0xd8 },
  'image/png': { ext: 'png', sig: (b) => b.subarray(0, 4).toString('hex') === '89504e47' },
  'image/webp': { ext: 'webp', sig: (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' },
};
const OFF: PhoneAttendanceDto = { enabled: false, firstIn: null, state: null, site: null, outings: [], selfieNeeded: false, selfieAt: null };

type Settings = AttendanceSettingsDto;
interface Staff {
  id: string;
  name: string;
  plateNumber: string | null;
  branchId: string | null;
  deviceId: string | null;
}

/** The shift and limits a person's day is worked out with; saved with the day. */
interface DayRules {
  shift: string;
  days: number[];
  startMin: number;
  endMin: number;
  graceMin: number;
  shortExitMin: number;
  noSignalMin: number;
  halfDayMin: number;
  fullDayMin: number;
  /** Added 2026-11-07; days saved before have none (= off, so their figures don't change). */
  travelMaxMin?: number;
  breakMin?: number;
  overtimeMinMin?: number;
  overtimeOn?: boolean;
  /** Added 2026-12-26; days saved before have none (= COUNT, so their figures don't change). */
  earlyWork?: EarlyWorkRule;
  earlyGraceMin?: number;
  /** Added 2026-12-26 (v1.42); days saved before have none (= AUTO, no overtime approval). */
  mode?: AttendanceMode;
  overtimeApproval?: boolean;
}

interface SavedDay {
  objectId: string;
  row: unknown;
  rules: unknown;
  overrideStatus: string | null;
  overrideNote: string | null;
}

export type AttendanceAlertType = 'ATTENDANCE_NOT_ARRIVED' | 'ATTENDANCE_ABSENT' | 'ATTENDANCE_LEFT_SITE' | 'ATTENDANCE_STILL_OUT' | 'ATTENDANCE_REQUEST' | 'FIELD_JOB';
type AlertType = AttendanceAlertType;

/** The stored request policy over the defaults (older rows: none). */
export function policyOf(v: unknown): AttendanceRequestPolicy {
  const o = v && typeof v === 'object' ? (v as Partial<AttendanceRequestPolicy>) : {};
  return { ...DEFAULT_REQUEST_POLICY, ...o, leaveTypes: Array.isArray(o.leaveTypes) ? o.leaveTypes : DEFAULT_REQUEST_POLICY.leaveTypes };
}

/** An approved request as it changes one day. */
interface DayRequest {
  kind: string;
  leaveTypeId: string | null;
  half: string | null;
  fromMin: number | null;
  toMin: number | null;
  fromDay: string;
  toDay: string;
}

/** Phone fixes rougher than this (metres) are not a usable position for attendance. */
const SIGNAL_MAX_ACC_M = 300;

/**
 * A person's rules for one day with their approved requests: a half day of leave keeps half the shift (and half the
 * hours), permissions at the start / end shorten the shift and those in the middle are excused, and work from home
 * earns no overtime.
 */
export function rulesWithRequests<R extends { startMin: number; endMin: number; halfDayMin: number; fullDayMin: number; overtimeOn?: boolean }>(rules: R, reqs: readonly DayRequest[]): { rules: R; excused: { fromMin: number; toMin: number }[]; permissionMin: number } {
  let r = { ...rules };
  const leave = reqs.find((x) => x.kind === 'LEAVE');
  if (leave?.half) r = { ...r, ...halfShift(r.startMin, r.endMin, leave.half as LeaveHalf), fullDayMin: Math.round(r.fullDayMin / 2), halfDayMin: Math.round(r.halfDayMin / 2) };
  const perms = reqs.filter((x) => x.kind === 'PERMISSION' && x.fromMin !== null && x.toMin !== null).map((x) => ({ fromMin: x.fromMin!, toMin: x.toMin! }));
  const permissionMin = perms.reduce((sum, p) => sum + Math.max(0, p.toMin - p.fromMin), 0);
  let excused: { fromMin: number; toMin: number }[] = [];
  if (perms.length) {
    const x = shiftWithPermissions(r.startMin, r.endMin, perms);
    excused = x.excused;
    const middle = excused.reduce((sum, p) => sum + (p.toMin - p.fromMin), 0);
    r = { ...r, startMin: x.startMin, endMin: x.endMin, fullDayMin: Math.max(0, r.fullDayMin - middle) };
  }
  if (reqs.some((x) => x.kind === 'WFH' || x.kind === 'TOUR')) r = { ...r, overtimeOn: false };
  return { rules: r, excused, permissionMin };
}

const rulesFor = (s: Settings, p: Pick<Staff, 'id' | 'branchId'>): DayRules => {
  const shift = shiftOf(s, p.id, p.branchId);
  return { shift: shift.name, days: shift.days, startMin: shift.startMin, endMin: shift.endMin, graceMin: s.graceMin, shortExitMin: s.shortExitMin, noSignalMin: s.noSignalMin, halfDayMin: s.halfDayMin, fullDayMin: s.fullDayMin, travelMaxMin: shift.travelMaxMin, breakMin: shift.breakMin, overtimeMinMin: s.overtimeMinMin ?? 15, overtimeOn: s.overtimeOn !== false, earlyWork: s.earlyWork ?? 'COUNT', earlyGraceMin: s.earlyGraceMin ?? EARLY_GRACE_MIN, mode: modeOf(s, p.id, p.branchId), overtimeApproval: !!s.overtimeApproval };
};

function windowOf(r: DayRules, day: string, tz: string): AttendanceWindow {
  const at = (min: number) => zonedTimeToUtc(day, Math.floor(min / 60), min % 60, tz);
  return {
    workingDay: r.days.includes(new Date(`${day}T12:00:00Z`).getUTCDay()),
    dayStart: localMidnight(day, tz),
    dayEnd: localMidnight(addDays(day, 1), tz),
    start: at(r.startMin),
    grace: at(r.startMin + r.graceMin),
    end: at(r.endMin),
    shortExitMin: r.shortExitMin,
    halfDayMin: r.halfDayMin,
    fullDayMin: r.fullDayMin,
    travelMaxMin: r.travelMaxMin ?? 0,
    breakMin: r.breakMin ?? 0,
    overtimeMinMin: r.overtimeMinMin,
    overtimeOn: r.overtimeOn,
    earlyWork: r.earlyWork,
    earlyFrom: at(r.startMin) - (r.earlyGraceMin ?? 0) * 60_000,
    overtimeApproval: !!r.overtimeApproval,
  };
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const fix = (lat: number | null, lng: number | null, accuracyM: number | null): AttendanceFix | null => (lat === null || lng === null ? null : { lat, lng, accuracyM });

/** A saved or computed row with the manual correction on top. */
function withOverride(row: AttendanceRowDto, saved: SavedDay | undefined): AttendanceRowDto {
  const o = saved?.overrideStatus as AttendanceOverride | null | undefined;
  const base = { ...row, corrected: false, correctionNote: null };
  if (!o) return base;
  const status: AttendanceStatus = o === 'HALF_DAY' ? 'PRESENT' : o;
  // Absent / day off by hand: no late, early leave or overtime on that day. A half day earns no overtime.
  const off = o === 'ABSENT' || o === 'DAY_OFF';
  return {
    ...base,
    status,
    halfDay: o === 'HALF_DAY',
    corrected: true,
    correctionNote: saved?.overrideNote ?? null,
    ...(off ? { lateMin: 0, earlyMin: 0, overtimeMin: 0 } : o === 'HALF_DAY' ? { overtimeMin: 0 } : {}),
  };
}

/**
 * Staff attendance from work-site geofence visits (GeofenceVisit): today's board, a timesheet, admin decisions on time
 * outside the site, saved days, and a job raising ATTENDANCE_NOT_ARRIVED (grace over, nobody arrived),
 * ATTENDANCE_ABSENT (working day ended), ATTENDANCE_LEFT_SITE (outside during the shift, past the short-exit limit) and
 * ATTENDANCE_STILL_OUT (still outside after the reminder time) through the normal alert pipeline, once each.
 */
@Injectable()
export class AttendanceService {
  private readonly logger = new Logger('Attendance');
  private readonly instance = randomUUID();
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    @Optional() private readonly geocoding?: GeocodingService,
  ) {}

  async settings(companyId: string): Promise<Settings> {
    const r = await this.prisma.attendanceSettings.findUnique({ where: { companyId } });
    if (!r) return { ...DEFAULT_ATTENDANCE, requests: policyOf(null) };
    return {
      enabled: r.enabled,
      geofenceIds: r.geofenceIds,
      objectIds: r.objectIds,
      days: r.days,
      startMin: r.startMin,
      endMin: r.endMin,
      graceMin: r.graceMin,
      shifts: r.shifts as unknown as AttendanceShiftDto[],
      shortExitMin: r.shortExitMin,
      noSignalMin: r.noSignalMin,
      halfDayMin: r.halfDayMin,
      fullDayMin: r.fullDayMin,
      outReminderMin: r.outReminderMin,
      anyBranchObjectIds: r.anyBranchObjectIds,
      selfieRequired: r.selfieRequired,
      checkInProof: (r.checkInProof as CheckInProof) ?? 'PHOTO',
      otherBranchSites: r.otherBranchSites,
      travelMaxMin: r.travelMaxMin,
      breakMin: r.breakMin,
      overtimeMinMin: r.overtimeMinMin,
      overtimeOn: r.overtimeOn,
      trackWorkHoursOnly: r.trackWorkHoursOnly,
      workHoursMarginMin: r.workHoursMarginMin,
      requests: policyOf(r.requestPolicy),
      checkInButtons: r.checkInButtons,
      earlyWork: (r.earlyWork as EarlyWorkRule) ?? 'COUNT',
      earlyGraceMin: r.earlyGraceMin,
      attendanceMode: (r.attendanceMode as AttendanceMode) ?? 'AUTO',
      modeOverrides: Array.isArray(r.modeOverrides) ? (r.modeOverrides as unknown as AttendanceModeOverride[]) : [],
      checkInOpensMin: r.checkInOpensMin,
      overtimeApproval: r.overtimeApproval,
      identityCheck: effectiveIdentityCheck(r.identityCheck as IdentityCheck),
      faceAction: (r.faceAction as FaceAction) ?? 'FLAG',
      placeProof: r.placeProof?.length ? (r.placeProof as PlaceProof[]) : ['GPS'],
      officeWifi: Array.isArray(r.officeWifi) ? (r.officeWifi as unknown as OfficeWifi[]) : [],
      offsiteCheckIn: (r.offsiteCheckIn as OffsiteCheckIn) ?? 'APPROVAL',
    };
  }

  async saveSettings(ctx: AuthContext, s: Settings): Promise<Settings> {
    const error = attendanceSettingsError(s) ?? (s.requests ? requestPolicyError(s.requests) : null);
    if (error) throw new BadRequestException(error);
    const before = await this.settings(ctx.companyId);
    const p = s.requests ?? before.requests ?? policyOf(null);
    const requests: AttendanceRequestPolicy = {
      ...p,
      leaveTypes: p.leaveTypes.map((t) => ({ id: t.id, name: t.name.trim(), code: t.code.trim().toUpperCase(), daysPerYear: t.daysPerYear, paid: !!t.paid, halfDayAllowed: !!t.halfDayAllowed, active: !!t.active })),
    };
    if (s.graceMin !== before.graceMin && !ctx.isSuperAdmin) throw new ForbiddenException('Only Super Admin can change the grace period');
    const shifts = s.shifts.map((x) => ({ id: x.id || randomUUID(), name: x.name.trim(), days: [...new Set(x.days)].sort(), startMin: x.startMin, endMin: x.endMin, branchIds: [...new Set(x.branchIds)], objectIds: [...new Set(x.objectIds)], breakMin: x.breakMin ?? null, travelMaxMin: x.travelMaxMin ?? null }));
    const data = {
      enabled: s.enabled,
      geofenceIds: [...new Set(s.geofenceIds)],
      objectIds: [...new Set(s.objectIds)],
      days: [...new Set(s.days)].sort(),
      startMin: s.startMin,
      endMin: s.endMin,
      graceMin: s.graceMin,
      shifts: shifts as unknown as Prisma.InputJsonValue,
      shortExitMin: s.shortExitMin,
      noSignalMin: s.noSignalMin,
      halfDayMin: s.halfDayMin,
      fullDayMin: s.fullDayMin,
      outReminderMin: s.outReminderMin,
      anyBranchObjectIds: [...new Set(s.anyBranchObjectIds)],
      selfieRequired: s.selfieRequired,
      checkInProof: s.checkInProof ?? 'PHOTO',
      otherBranchSites: s.otherBranchSites ?? before.otherBranchSites ?? true,
      travelMaxMin: s.travelMaxMin ?? before.travelMaxMin ?? 120,
      breakMin: s.breakMin ?? before.breakMin ?? 45,
      overtimeMinMin: s.overtimeMinMin ?? before.overtimeMinMin ?? 15,
      overtimeOn: s.overtimeOn ?? before.overtimeOn ?? true,
      trackWorkHoursOnly: s.trackWorkHoursOnly ?? before.trackWorkHoursOnly ?? false,
      workHoursMarginMin: s.workHoursMarginMin ?? before.workHoursMarginMin ?? 60,
      requestPolicy: requests as unknown as Prisma.InputJsonValue,
      checkInButtons: s.checkInButtons ?? before.checkInButtons ?? false,
      earlyWork: s.earlyWork ?? before.earlyWork ?? 'COUNT',
      earlyGraceMin: s.earlyGraceMin ?? before.earlyGraceMin ?? EARLY_GRACE_MIN,
      attendanceMode: s.attendanceMode ?? before.attendanceMode ?? 'AUTO',
      modeOverrides: (s.modeOverrides ?? before.modeOverrides ?? []).filter((o) => o.mode !== (s.attendanceMode ?? before.attendanceMode ?? 'AUTO') || o.branchIds.length || o.objectIds.length).map((o) => ({ mode: o.mode, branchIds: [...new Set(o.branchIds)], objectIds: [...new Set(o.objectIds)] })) as unknown as Prisma.InputJsonValue,
      checkInOpensMin: s.checkInOpensMin === undefined ? (before.checkInOpensMin ?? null) : s.checkInOpensMin,
      overtimeApproval: s.overtimeApproval ?? before.overtimeApproval ?? false,
      identityCheck: effectiveIdentityCheck(s.identityCheck ?? before.identityCheck),
      faceAction: s.faceAction ?? before.faceAction ?? 'FLAG',
      placeProof: [...new Set(s.placeProof ?? before.placeProof ?? ['GPS'])],
      officeWifi: (s.officeWifi ?? before.officeWifi ?? []).map((w) => ({ name: w.name.trim().replace(/^"(.*)"$/, '$1'), branchId: w.branchId ?? null })) as unknown as Prisma.InputJsonValue,
      offsiteCheckIn: s.offsiteCheckIn ?? before.offsiteCheckIn ?? 'APPROVAL',
      updatedById: ctx.userId,
    };
    await this.prisma.attendanceSettings.upsert({ where: { companyId: ctx.companyId }, create: { companyId: ctx.companyId, ...data }, update: data });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'AttendanceSettings', entityId: ctx.companyId, before: { ...before }, after: { ...data } });
    return this.settings(ctx.companyId);
  }

  private async tz(companyId: string): Promise<string> {
    return (await this.prisma.company.findUnique({ where: { id: companyId }, select: { timezone: true } }))?.timezone ?? 'Asia/Kolkata';
  }

  /** Staff covered: the chosen people, else every active person (phone / ID card) — limited to the caller's scope. */
  private async staff(companyId: string, s: Settings, ctx?: AuthContext, branchId?: string): Promise<Staff[]> {
    const rows = await this.prisma.trackedObject.findMany({
      where: { AND: [ctx ? allCompaniesOr(ctx, objectScopeWhere(ctx)) : {}, { companyId, isActive: true }, s.objectIds.length ? { id: { in: s.objectIds } } : { type: 'PERSON' }, branchId ? { branchId } : {}] },
      select: { id: true, name: true, plateNumber: true, branchId: true, assignments: { where: { toTime: null }, take: 1, select: { deviceId: true } } },
      orderBy: { name: 'asc' },
    });
    return rows.map((o) => ({ id: o.id, name: o.name, plateNumber: o.plateNumber, branchId: o.branchId, deviceId: o.assignments[0]?.deviceId ?? null }));
  }

  private async savedDays(staff: Staff[], day: string): Promise<Map<string, SavedDay>> {
    if (!staff.length) return new Map();
    const rows = await this.prisma.attendanceDay.findMany({ where: { objectId: { in: staff.map((p) => p.id) }, day }, select: { objectId: true, row: true, rules: true, overrideStatus: true, overrideNote: true } });
    return new Map(rows.map((r) => [r.objectId, r]));
  }

  /**
   * Periods without phone data per person, between `from` and `to`. Fake (mock) locations don't count as data: such a
   * phone's position is unknown, and it would otherwise look inside for as long as it keeps reporting.
   */
  // Rough phone fixes (tower / Wi-Fi estimates, accuracy worse than this) do not count as signal: the phone's place is
  // unknown, so the day shows "No GPS fix" instead of keeping the last Inside / Outside.
  private async dataPauses(ids: string[], from: number, to: number, minMin: number): Promise<Map<string, { first: number | null; last: number | null; pauses: TimeSpan[] }>> {
    const out = new Map<string, { first: number | null; last: number | null; pauses: TimeSpan[] }>();
    if (!ids.length || to <= from) return out;
    const fromIso = new Date(from).toISOString();
    const toIso = new Date(to).toISOString();
    const [bounds, pauses] = await Promise.all([
      this.prisma.$queryRaw<{ id: string; first: Date; last: Date }[]>`
        SELECT "objectId"::text AS id, min("fixTime") AS first, max("fixTime") AS last FROM "Position"
        WHERE "objectId" = ANY(${ids}::text[]::uuid[]) AND "fixTime" >= ${fromIso}::text::timestamptz AND "fixTime" < ${toIso}::text::timestamptz
          AND COALESCE("attributes"->>'mock', '') <> 'true'
          AND COALESCE(("attributes"->>'accuracyM')::float8, 0) <= ${SIGNAL_MAX_ACC_M}
        GROUP BY 1`,
      this.prisma.$queryRaw<{ id: string; prev: Date; at: Date }[]>`
        SELECT id, prev, at FROM (
          SELECT "objectId"::text AS id, "fixTime" AS at, lag("fixTime") OVER (PARTITION BY "objectId" ORDER BY "fixTime") AS prev FROM "Position"
          WHERE "objectId" = ANY(${ids}::text[]::uuid[]) AND "fixTime" >= ${fromIso}::text::timestamptz AND "fixTime" < ${toIso}::text::timestamptz
            AND COALESCE("attributes"->>'mock', '') <> 'true'
          AND COALESCE(("attributes"->>'accuracyM')::float8, 0) <= ${SIGNAL_MAX_ACC_M}
        ) q WHERE at - prev >= ${minMin}::int * interval '1 minute'`,
    ]);
    for (const b of bounds) out.set(b.id, { first: b.first.getTime(), last: b.last.getTime(), pauses: [] });
    for (const p of pauses) out.get(p.id)?.pauses.push({ from: p.prev.getTime(), to: p.at.getTime() });
    return out;
  }

  /**
   * Works out the day of the given people from visits, phone data and decisions, using the rules saved with the day
   * when there are any. Without `withSignal` no-signal periods are skipped (the alert job needs no figures).
   */
  private async workOut(companyId: string, s: Settings, staff: Staff[], day: string, tz: string, now: number, saved: Map<string, SavedDay>, withSignal = true): Promise<Map<string, { row: AttendanceRowDto; rules: DayRules }>> {
    const out = new Map<string, { row: AttendanceRowDto; rules: DayRules }>();
    if (!staff.length) return out;
    const dayStart = localMidnight(day, tz);
    const dayEnd = localMidnight(addDays(day, 1), tz);
    const ids = staff.map((x) => x.id);
    const branchIds = [...new Set(staff.map((p) => p.branchId).filter((b): b is string => !!b))];
    // Punches are needed for the Check In / Check Out buttons and for the Office / Field force modes.
    const modeFor = (p: Staff) => (saved.get(p.id)?.rules as DayRules | null | undefined)?.mode ?? modeOf(s, p.id, p.branchId);
    const wantPunches = !!s.checkInButtons || staff.some((p) => PUNCH_MODES.includes(modeFor(p)));
    const [visits, sites, decisions, branches, signal, selfies, approved, holidays, punches, mocked] = await Promise.all([
      s.geofenceIds.length
        ? this.prisma.geofenceVisit.findMany({
            where: { companyId, objectId: { in: ids }, geofenceId: { in: s.geofenceIds }, enterTime: { lt: new Date(dayEnd) }, OR: [{ exitTime: null }, { exitTime: { gt: new Date(dayStart) } }] },
            select: { objectId: true, geofenceId: true, enterTime: true, exitTime: true, enterLat: true, enterLng: true, enterAccM: true, exitLat: true, exitLng: true, exitAccM: true },
          })
        : [],
      this.prisma.geofence.findMany({ where: { id: { in: s.geofenceIds } }, select: { id: true, name: true, branchId: true } }),
      this.prisma.attendanceOuting.findMany({ where: { objectId: { in: ids }, leftAt: { gte: new Date(dayStart), lt: new Date(dayEnd) } }, select: { objectId: true, leftAt: true, kind: true, note: true, employeeKind: true, employeeNote: true, decidedById: true } }),
      branchIds.length ? this.prisma.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true } }) : [],
      withSignal ? this.dataPauses(ids, dayStart, Math.min(now, dayEnd), Math.min(s.noSignalMin, ...[...saved.values()].map((x) => (x.rules as DayRules | null)?.noSignalMin ?? s.noSignalMin))) : null,
      this.prisma.attendanceSelfie.findMany({ where: { objectId: { in: ids }, day }, select: { objectId: true, takenAt: true, lat: true, lng: true, videoAt: true } }),
      this.prisma.attendanceRequest.findMany({ where: { objectId: { in: ids }, status: 'APPROVED', fromDay: { lte: day }, toDay: { gte: day } }, select: { objectId: true, kind: true, leaveTypeId: true, half: true, fromMin: true, toMin: true, fromDay: true, toDay: true } }),
      this.prisma.companyHoliday.findMany({ where: { companyId, day }, select: { branchId: true, name: true } }),
      wantPunches ? this.prisma.attendancePunch.findMany({ where: { objectId: { in: ids }, day }, orderBy: { at: 'asc' }, select: { id: true, objectId: true, kind: true, at: true, lat: true, lng: true, accM: true, site: true, via: true, offsite: true, note: true, faceOk: true, faceScore: true, photoKey: true } }) : [],
      // Phones that used a fake-location app that day (the processor marks those points mock).
      withSignal
        ? this.prisma.$queryRaw<{ id: string }[]>`SELECT DISTINCT "objectId"::text AS id FROM "Position" WHERE "objectId" = ANY(${ids}::text[]::uuid[]) AND "fixTime" >= ${new Date(dayStart).toISOString()}::text::timestamptz AND "fixTime" < ${new Date(Math.min(now, dayEnd)).toISOString()}::text::timestamptz AND "attributes"->>'mock' = 'true'`.catch(() => [])
        : [],
    ]);
    const mockIds = new Set(mocked.map((x) => x.id));
    const leaveTypes = new Map((s.requests ?? policyOf(null)).leaveTypes.map((t) => [t.id, t]));
    const selfieAt = new Map(selfies.map((x) => [x.objectId, x.takenAt]));
    const videoAt = new Map(selfies.filter((x) => x.videoAt).map((x) => [x.objectId, x.videoAt!]));
    const wantsVideo = s.selfieRequired && (s.checkInProof ?? 'PHOTO') !== 'PHOTO';
    const selfieFix = new Map(selfies.map((x) => [x.objectId, x.lat !== null && x.lng !== null ? { lat: x.lat, lng: x.lng, accuracyM: null } : null]));
    const siteOf = new Map(sites.map((g) => [g.id, g]));
    const branchName = new Map(branches.map((b) => [b.id, b.name]));
    for (const p of staff) {
      const rules = (saved.get(p.id)?.rules as DayRules | null | undefined) ?? rulesFor(s, p);
      const reqs = approved.filter((x) => x.objectId === p.id);
      const leaveReq = reqs.find((x) => x.kind === 'LEAVE') ?? null;
      const wfh = reqs.some((x) => x.kind === 'WFH');
      const adjusted = rulesWithRequests(rules, reqs);
      const w = windowOf(adjusted.rules, day, tz);
      const at = (min: number) => zonedTimeToUtc(day, Math.floor(min / 60), min % 60, tz);
      if (adjusted.excused.length) w.excused = adjusted.excused.map((x) => ({ from: at(x.fromMin), to: at(x.toMin) }));
      // A company holiday (for everyone or this person's branch) is a day off; work on it counts as overtime.
      const holiday = holidays.find((h) => !h.branchId || h.branchId === p.branchId)?.name ?? null;
      if (holiday && w.workingDay) {
        w.workingDay = false;
        w.holiday = true;
      }
      const mode = rules.mode ?? 'AUTO';
      // Office / Field force: attendance comes from the Check In / Check Out buttons, not from the work site visits.
      const own = PUNCH_MODES.includes(mode) ? [] : visits.filter((v) => v.objectId === p.id && siteCountsFor(s, p.id, p.branchId, siteOf.get(v.geofenceId)?.branchId ?? null));
      const mine: Visit[] = own
        .map((v) => ({
          enter: v.enterTime.getTime(),
          exit: v.exitTime?.getTime() ?? staleOpenEnd(v, own),
          site: siteOf.get(v.geofenceId)?.name ?? '',
          enterFix: fix(v.enterLat, v.enterLng, v.enterAccM),
          exitFix: fix(v.exitLat, v.exitLng, v.exitAccM),
        }));
      // Work from home: the day starts with the check-in selfie and runs to the shift end, less any time without data.
      const homeSelfie = wfh ? selfieAt.get(p.id) : undefined;
      if (homeSelfie) mine.push({ enter: homeSelfie.getTime(), exit: now < w.end ? null : Math.max(w.end, homeSelfie.getTime()), site: 'Work from home', enterFix: selfieFix.get(p.id) ?? null, exitFix: null });
      // Approved time away on work counts as if at a site: on tour the whole shift, on duty and corrections their hours.
      const span = (from: number, to: number, site: string) => {
        if (now > from) mine.push({ enter: from, exit: now < to ? null : to, site, enterFix: null, exitFix: null });
      };
      const tour = reqs.some((x) => x.kind === 'TOUR') && w.workingDay;
      if (tour) span(w.start, w.end, 'On tour');
      let onDutyMin = 0;
      let correctedByRequest = false;
      for (const x of reqs) {
        if ((x.kind !== 'ON_DUTY' && x.kind !== 'CORRECTION') || x.fromMin === null || x.toMin === null) continue;
        span(at(x.fromMin), at(x.toMin), x.kind === 'ON_DUTY' ? 'On duty' : 'Corrected');
        if (x.kind === 'ON_DUTY') onDutyMin += x.toMin - x.fromMin;
        else correctedByRequest = true;
        (w.earlyApproved ??= []).push({ from: at(x.fromMin), to: at(x.toMin) });
      }
      // Check In / Check Out buttons: each Check In runs to the next Check Out (or now / the shift end).
      // A Check In without a Check Out ends at the shift end once AUTO_CHECKOUT_MIN past it ("No check-out").
      const myPunches = punches.filter((x) => x.objectId === p.id);
      let noCheckOut = false;
      for (let i = 0; i < myPunches.length; i++) {
        const x = myPunches[i];
        // An off-site Check In counts only once the admin approves it.
        if (x.kind !== 'IN' || x.offsite === 'PENDING' || x.offsite === 'REJECTED') continue;
        const outAt = myPunches.slice(i + 1).find((y) => y.kind === 'OUT');
        const autoOut = Math.max(w.end, x.at.getTime()) + AUTO_CHECKOUT_MIN * 60_000;
        if (!outAt && now >= autoOut) noCheckOut = true;
        const exit = outAt ? outAt.at.getTime() : now < autoOut ? null : Math.max(w.end, x.at.getTime());
        mine.push({ enter: x.at.getTime(), exit, site: x.site ?? 'Check In', enterFix: fix(x.lat, x.lng, x.accM), exitFix: outAt ? fix(outAt.lat, outAt.lng, outAt.accM) : null, checkedOut: !!outAt });
      }
      const taken = new Map(decisions.filter((d) => d.objectId === p.id).map((d) => [d.leftAt.getTime(), { kind: d.kind as OutingKind, note: d.note, employeeKind: d.employeeKind as OutingKind | null, employeeNote: d.employeeNote, decidedByAdmin: !!d.decidedById }]));
      const mineSignal = signal?.get(p.id);
      // Office / Field force: the phone sends nothing outside Check In – Check Out on purpose, so missing data is not "no signal".
      const gaps = signal && !PUNCH_MODES.includes(mode) ? signalGaps(mineSignal?.pauses ?? [], mineSignal?.first ?? null, mineSignal?.last ?? null, dayStart, Math.min(now, dayEnd), rules.noSignalMin * 60_000) : [];
      const computed = attendanceOf(mine, w, now, gaps, taken);
      // A whole day of leave with nobody at work shows as a day off (the leave field says which); coming in anyway counts.
      const wholeLeave = !!leaveReq && !leaveReq.half && w.workingDay && computed.firstIn === null;
      const r = wholeLeave ? { ...computed, status: 'DAY_OFF' as AttendanceStatus, halfDay: false, lateMin: 0, earlyMin: 0, overtimeMin: 0 } : computed;
      const type = leaveReq?.leaveTypeId ? leaveTypes.get(leaveReq.leaveTypeId) : undefined;
      const leave: AttendanceRowLeave | null = leaveReq ? { typeId: leaveReq.leaveTypeId ?? '', name: type?.name ?? leaveReq.leaveTypeId ?? 'Leave', code: type?.code ?? '', paid: type?.paid ?? true, half: (leaveReq.half as LeaveHalf | null) ?? null } : null;
      out.set(p.id, {
        rules,
        row: {
          objectId: p.id,
          name: p.plateNumber && p.plateNumber !== p.name ? `${p.name} (${p.plateNumber})` : p.name,
          day,
          status: r.status,
          halfDay: r.halfDay,
          firstIn: iso(r.firstIn),
          lastOut: iso(r.lastOut),
          onSiteMin: r.onSiteMin,
          workedMin: r.workedMin,
          officialMin: r.officialMin,
          personalMin: r.personalMin,
          unexplainedMin: r.unexplainedMin,
          noSignalMin: r.noSignalMin,
          site: r.site,
          lateMin: r.lateMin,
          earlyMin: r.earlyMin,
          overtimeMin: r.overtimeMin,
          branch: p.branchId ? (branchName.get(p.branchId) ?? null) : null,
          shift: rules.shift,
          state: r.state,
          carriedOver: r.carriedOver,
          inFix: r.inFix,
          outFix: r.outFix,
          outings: r.outings.map((o) => ({ ...o, leftAt: new Date(o.leftAt).toISOString(), returnedAt: iso(o.returnedAt) })),
          corrected: false,
          correctionNote: null,
          selfieAt: iso(selfieAt.get(p.id)?.getTime() ?? null),
          selfieFix: selfieFix.get(p.id) ?? null,
          selfieMissing: (s.selfieRequired && !!r.firstIn && r.status !== 'DAY_OFF' && !selfieAt.has(p.id)) || (wfh && w.workingDay && !wholeLeave && now >= w.start && !selfieAt.has(p.id)),
          videoAt: iso(videoAt.get(p.id)?.getTime() ?? null),
          videoMissing: wantsVideo && !wfh && !!r.firstIn && r.status !== 'DAY_OFF' && !videoAt.has(p.id),
          leave,
          wfh,
          permissionMin: adjusted.permissionMin,
          holiday,
          onDutyMin,
          tour,
          correctedByRequest,
          punches: myPunches.map((x) => ({ id: x.id, kind: x.kind as 'IN' | 'OUT', at: x.at.toISOString(), via: (x.via as PunchVia | null) ?? null, site: x.site, offsite: (x.offsite as OffsiteStatus | null) ?? null, note: x.note, faceOk: x.faceOk, faceScore: x.faceScore, hasPhoto: !!x.photoKey })),
          offsiteWaiting: myPunches.filter((x) => x.offsite === 'PENDING').length,
          faceMismatch: myPunches.filter((x) => x.faceOk === false).length,
          mode,
          noCheckOut,
          mockGps: mockIds.has(p.id),
          overtimeHeld: r.overtimeHeld ? { from: new Date(r.overtimeHeld.from).toISOString(), to: new Date(r.overtimeHeld.to).toISOString(), minutes: r.overtimeHeld.minutes } : null,
          earlyStart: r.earlyStart ? { from: new Date(r.earlyStart.from).toISOString(), to: new Date(r.earlyStart.to).toISOString(), minutes: r.earlyStart.minutes } : null,
        },
      });
    }
    return out;
  }

  /** Attendance of every staff member for one local day: saved figures for past days, worked out otherwise. */
  private async compute(companyId: string, s: Settings, staff: Staff[], day: string, tz: string, now: number): Promise<AttendanceRowDto[]> {
    const saved = await this.savedDays(staff, day);
    const past = day < localDayKey(now, tz);
    const fresh = await this.workOut(companyId, s, staff.filter((p) => !(past && saved.get(p.id)?.row)), day, tz, now, saved);
    return staff.map((p) => {
      const mine = saved.get(p.id);
      const row = fresh.get(p.id)?.row ?? (mine?.row as unknown as AttendanceRowDto);
      return withOverride(row, mine);
    });
  }

  async day(ctx: AuthContext, dayParam?: string, branchId?: string, now = Date.now()): Promise<AttendanceDayDto> {
    const s = await this.settings(ctx.companyId);
    const tz = await this.tz(ctx.companyId);
    const day = dayParam && isDayKey(dayParam) ? dayParam : localDayKey(now, tz);
    const rows = s.enabled ? await this.compute(ctx.companyId, s, await this.staff(ctx.companyId, s, ctx, branchId), day, tz, now) : [];
    const counts = { PRESENT: 0, LATE: 0, NOT_ARRIVED: 0, ABSENT: 0, DAY_OFF: 0, UPCOMING: 0 } as Record<AttendanceStatus, number>;
    let halfDays = 0;
    let onLeave = 0;
    let wfh = 0;
    for (const r of rows) {
      if (r.wfh) wfh++;
      if (r.leave && !r.leave.half && r.status === 'DAY_OFF') onLeave++;
      else if (r.halfDay) halfDays++;
      else counts[r.status]++;
    }
    return { day, enabled: s.enabled, workingDay: s.days.includes(new Date(`${day}T12:00:00Z`).getUTCDay()), rows, counts, halfDays, onLeave, wfh };
  }

  /**
   * Timesheet rows (person × day) for a date range: at most 62 days for everyone, or 366 days for one person
   * (`objectId`, Employee insights). Days past the limit are left out.
   */
  async timesheet(ctx: AuthContext, from: string, to: string, branchId?: string, now = Date.now(), objectId?: string): Promise<AttendanceRowDto[]> {
    if (!isDayKey(from) || !isDayKey(to) || from > to) throw new BadRequestException('Choose a valid date range');
    const s = await this.settings(ctx.companyId);
    if (!s.enabled) return [];
    const tz = await this.tz(ctx.companyId);
    let staff = await this.staff(ctx.companyId, s, ctx, branchId);
    if (objectId && daysBetween(from, to) >= MAX_TIMESHEET_DAYS) {
      const company = await this.prisma.company.findUnique({ where: { id: ctx.companyId }, select: { settings: true, isPlatform: true } });
      if (!company || !companyFeatures(company).includes('attendanceInsightsPlus')) throw new ForbiddenException('Longer periods are part of Advanced attendance insights. Ask VeeTrax support to turn it on.');
    }
    if (objectId) {
      staff = staff.filter((p) => p.id === objectId);
      if (!staff.length) throw new NotFoundException('Staff member not found');
    }
    const limit = objectId ? MAX_PERSON_DAYS : MAX_TIMESHEET_DAYS;
    const out: AttendanceRowDto[] = [];
    for (let d = from, n = 0; d <= to && n < limit; d = addDays(d, 1), n++) out.push(...(await this.compute(ctx.companyId, s, staff, d, tz, now)));
    return out;
  }

  /** Timesheet rows for a report: limited to the people in its scope, and to the days a timesheet can cover. */
  async reportRows(ctx: AuthContext, from: string, to: string, objectIds: ReadonlySet<string>, now = Date.now()): Promise<AttendanceRowDto[]> {
    if (daysBetween(from, to) >= MAX_TIMESHEET_DAYS) throw new BadRequestException(`Attendance reports cover up to ${MAX_TIMESHEET_DAYS} days`);
    return (await this.timesheet(ctx, from, to, undefined, now)).filter((r) => objectIds.has(r.objectId));
  }

  // ───────────── admin decisions ─────────────

  private async person(ctx: AuthContext, s: Settings, objectId: string): Promise<Staff> {
    const p = (await this.staff(ctx.companyId, s, ctx)).find((x) => x.id === objectId);
    if (!p) throw new NotFoundException('Staff member not found');
    return p;
  }

  private async saveDay(companyId: string, objectId: string, day: string, row: AttendanceRowDto, rules: DayRules): Promise<void> {
    const data = { row: row as unknown as Prisma.InputJsonValue, rules: rules as unknown as Prisma.InputJsonValue };
    await this.prisma.attendanceDay.upsert({ where: { objectId_day: { objectId, day } }, create: { companyId, objectId, day, ...data }, update: data });
  }

  /** Official duty / personal time for an outing; UNEXPLAINED takes the decision back. */
  async decideOuting(ctx: AuthContext, b: { objectId: string; leftAt: string; kind: OutingKind; note?: string }, now = Date.now()): Promise<AttendanceRowDto> {
    const leftAt = new Date(b.leftAt);
    if (Number.isNaN(leftAt.getTime())) throw new BadRequestException('Invalid time');
    const s = await this.settings(ctx.companyId);
    const tz = await this.tz(ctx.companyId);
    const p = await this.person(ctx, s, b.objectId);
    const day = localDayKey(leftAt.getTime(), tz);
    const saved = await this.savedDays([p], day);
    const current = (await this.workOut(ctx.companyId, s, [p], day, tz, now, saved)).get(p.id)!;
    // Past days whose visits were already removed by data retention can't be worked out again.
    if (!current.row.outings.some((o) => o.leftAt === leftAt.toISOString())) throw new BadRequestException('This outing is no longer in the tracking data');
    const note = b.note?.trim() || null;
    const key = { objectId_leftAt: { objectId: p.id, leftAt } };
    const previous = await this.prisma.attendanceOuting.findUnique({ where: key });
    // Taking back a decision with no answer from the employee leaves nothing to keep.
    if (b.kind === 'UNEXPLAINED' && !previous?.employeeKind) await this.prisma.attendanceOuting.deleteMany({ where: { objectId: p.id, leftAt } });
    else {
      const data = { kind: b.kind, note, decidedById: ctx.userId };
      await this.prisma.attendanceOuting.upsert({ where: key, create: { companyId: ctx.companyId, objectId: p.id, leftAt, ...data }, update: data });
    }
    const after = (await this.workOut(ctx.companyId, s, [p], day, tz, now, saved)).get(p.id)!;
    if (saved.get(p.id)?.row) await this.saveDay(ctx.companyId, p.id, day, after.row, after.rules);
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'AttendanceOuting', entityId: p.id, before: { leftAt: leftAt.toISOString(), kind: previous?.kind ?? 'UNEXPLAINED', note: previous?.note ?? null }, after: { leftAt: leftAt.toISOString(), kind: b.kind, note } });
    return withOverride(after.row, saved.get(p.id));
  }

  /** Corrects a day by hand; a null status takes the correction back. The figures stay as they are. */
  async correctDay(ctx: AuthContext, b: { objectId: string; day: string; status: AttendanceOverride | null; note?: string }, now = Date.now()): Promise<AttendanceRowDto> {
    if (!isDayKey(b.day)) throw new BadRequestException('Choose a valid date');
    const s = await this.settings(ctx.companyId);
    const tz = await this.tz(ctx.companyId);
    if (b.day > localDayKey(now, tz)) throw new BadRequestException('Future days cannot be corrected');
    const p = await this.person(ctx, s, b.objectId);
    const saved = await this.savedDays([p], b.day);
    const mine = saved.get(p.id);
    const note = b.note?.trim() || null;
    const data = b.status ? { overrideStatus: b.status, overrideNote: note, overrideById: ctx.userId, overrideAt: new Date(now) } : { overrideStatus: null, overrideNote: null, overrideById: null, overrideAt: null };
    await this.prisma.attendanceDay.upsert({ where: { objectId_day: { objectId: p.id, day: b.day } }, create: { companyId: ctx.companyId, objectId: p.id, day: b.day, ...data }, update: data });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'AttendanceDay', entityId: p.id, before: { day: b.day, status: mine?.overrideStatus ?? null, note: mine?.overrideNote ?? null }, after: { day: b.day, status: b.status, note } });
    return (await this.compute(ctx.companyId, s, [p], b.day, tz, now))[0];
  }

  // ───────────── the employee's phone ─────────────

  /**
   * Works out again the saved past days of one person from `fromDay` to `toDay` (after a request was approved or
   * cancelled), so the saved figures follow the decision. Today and later days are always worked out fresh.
   */
  async reworkSavedDays(companyId: string, objectId: string, fromDay: string, toDay: string, now = Date.now()): Promise<number> {
    const s = await this.settings(companyId);
    if (!s.enabled) return 0;
    const tz = await this.tz(companyId);
    const yesterday = addDays(localDayKey(now, tz), -1);
    const end = toDay < yesterday ? toDay : yesterday;
    if (end < fromDay) return 0;
    const p = (await this.staff(companyId, s)).find((x) => x.id === objectId);
    if (!p) return 0;
    const rows = await this.prisma.attendanceDay.findMany({ where: { objectId, day: { gte: fromDay, lte: end } }, select: { objectId: true, day: true, row: true, rules: true, overrideStatus: true, overrideNote: true } });
    let n = 0;
    for (const saved of rows) {
      if (!saved.row) continue;
      const fresh = (await this.workOut(companyId, s, [p], saved.day, tz, now, new Map([[p.id, saved]]))).get(p.id);
      if (fresh) await this.saveDay(companyId, p.id, saved.day, fresh.row, fresh.rules), n++;
    }
    return n;
  }

  /** Staff covered by attendance (in the caller's scope when given), with their branch and tracker. */
  async staffOf(companyId: string, ctx?: AuthContext): Promise<{ id: string; name: string; plateNumber: string | null; branchId: string | null; deviceId: string | null }[]> {
    return this.staff(companyId, await this.settings(companyId), ctx);
  }

  async timezone(companyId: string): Promise<string> {
    return this.tz(companyId);
  }

  /** The person a phone tracks (with the company's settings and today), when attendance covers them. */
  async phonePerson(deviceId: string) {
    return this.coveredPerson(deviceId);
  }

  /** The person a phone tracks, when attendance covers them. */
  private async coveredPerson(deviceId: string): Promise<{ s: Settings; p: Staff; companyId: string; tz: string; day: string; now: number } | null> {
    const a = await this.prisma.deviceAssignment.findFirst({ where: { deviceId, toTime: null }, select: { object: { select: { id: true, name: true, plateNumber: true, branchId: true, companyId: true, type: true, isActive: true } } } });
    const o = a?.object;
    if (!o?.isActive) return null;
    const s = await this.settings(o.companyId);
    if (!s.enabled) return null;
    if (s.objectIds.length ? !s.objectIds.includes(o.id) : o.type !== 'PERSON') return null;
    const now = Date.now();
    const tz = await this.tz(o.companyId);
    return { s, p: { id: o.id, name: o.name, plateNumber: o.plateNumber, branchId: o.branchId, deviceId }, companyId: o.companyId, tz, day: localDayKey(now, tz), now };
  }

  private async phoneRow(c: NonNullable<Awaited<ReturnType<AttendanceService['coveredPerson']>>>): Promise<AttendanceRowDto> {
    return (await this.workOut(c.companyId, c.s, [c.p], c.day, c.tz, c.now, new Map(), false)).get(c.p.id)!.row;
  }

  /** Privacy hours for the person this phone tracks (sent with its config); null = track all the time. */
  async phoneWorkWindow(deviceId: string): Promise<WorkWindow | null> {
    const c = await this.coveredPerson(deviceId);
    if (!c) return null;
    const mode = modeOf(c.s, c.p.id, c.p.branchId);
    if (mode !== 'FIELD' && mode !== 'AUTO_PRIVATE') return trackingWindowFor(c.s, c.p.id, c.p.branchId, { punchedIn: false, leftForTheDay: false });
    // Field force follows the buttons; track only at work stops once the person has left after the shift end.
    const r = await this.phoneRow(c);
    const punchedIn = !!r.punches?.length && r.punches[r.punches.length - 1].kind === 'IN' && !r.noCheckOut;
    const shift = shiftOf(c.s, c.p.id, c.p.branchId);
    const end = zonedTimeToUtc(c.day, Math.floor(shift.endMin / 60), shift.endMin % 60, c.tz);
    const leftForTheDay = shift.endMin > shift.startMin && !!r.firstIn && r.state !== 'INSIDE' && c.now >= end;
    return trackingWindowFor(c.s, c.p.id, c.p.branchId, { punchedIn, leftForTheDay });
  }

  /** What the employee's Tracker app shows. */
  async phoneStatus(deviceId: string): Promise<PhoneAttendanceDto> {
    const c = await this.coveredPerson(deviceId);
    if (!c) return OFF;
    const r = await this.phoneRow(c);
    // A whole day of leave: nothing to do today (older apps see attendance off; newer ones show the leave).
    // A holiday: the same, with its name. Pressing Check In on one still works (work on a holiday is overtime).
    const mode = modeOf(c.s, c.p.id, c.p.branchId);
    const buttons = !!c.s.checkInButtons || PUNCH_MODES.includes(mode);
    if (r.status === 'DAY_OFF' && !r.firstIn) return r.leave ? { ...OFF, leave: r.leave.name, leaveHalf: null } : r.holiday ? { ...OFF, holiday: r.holiday, checkInButtons: buttons, mode } : OFF;
    const shift = shiftOf(c.s, c.p.id, c.p.branchId);
    const opensAt = c.s.checkInOpensMin != null ? zonedTimeToUtc(c.day, Math.floor(shift.startMin / 60), shift.startMin % 60, c.tz) - c.s.checkInOpensMin * 60_000 : null;
    const wfhSelfie = !!r.wfh && !r.selfieAt && c.now < zonedTimeToUtc(c.day, Math.floor(shift.endMin / 60), shift.endMin % 60, c.tz) && c.now >= zonedTimeToUtc(c.day, Math.floor(shift.startMin / 60), shift.startMin % 60, c.tz) - 60 * 60_000;
    const shiftStartAt = zonedTimeToUtc(c.day, Math.floor(shift.startMin / 60), shift.startMin % 60, c.tz);
    let shiftEndAt = zonedTimeToUtc(c.day, Math.floor(shift.endMin / 60), shift.endMin % 60, c.tz);
    if (shiftEndAt <= shiftStartAt) shiftEndAt += 86_400_000;
    const punchedIn = r.punches?.length ? r.punches[r.punches.length - 1].kind === 'IN' && !r.noCheckOut : false;
    let card: TodayCardDto | null = null;
    try {
      card = buildTodayCard({ row: r, mode, punchedIn, buttons, shiftStart: shiftStartAt, shiftEnd: shiftEndAt, now: c.now, tz: c.tz });
    } catch {
      // The app words the card itself without one.
    }
    return {
      enabled: true,
      card,
      identityCheck: c.s.identityCheck ?? 'NONE',
      firstIn: r.firstIn,
      state: r.state,
      site: r.site,
      outings: r.outings.filter((o) => !o.employeeKind && !o.decidedByAdmin && !o.auto).map((o) => ({ leftAt: o.leftAt, returnedAt: o.returnedAt, minutes: o.minutes, site: o.site })).reverse(),
      selfieNeeded: wfhSelfie || (!r.wfh && !!r.selfieMissing && r.state === 'INSIDE'),
      selfieAt: r.selfieAt ?? null,
      proof: c.s.checkInProof ?? 'PHOTO',
      videoNeeded: !!r.videoMissing && r.state === 'INSIDE',
      videoAt: r.videoAt ?? null,
      shiftStartMin: shift.startMin,
      shiftEndMin: shift.endMin,
      lastOut: r.lastOut,
      workedMin: r.workedMin,
      wfh: !!r.wfh,
      leave: r.leave?.name ?? null,
      leaveHalf: r.leave?.half ?? null,
      holiday: r.holiday ?? null,
      tour: !!r.tour,
      checkInButtons: buttons,
      punchedIn: r.punches?.length ? r.punches[r.punches.length - 1].kind === 'IN' && !r.noCheckOut : false,
      lastPunchAt: r.punches?.length ? r.punches[r.punches.length - 1].at : null,
      mode,
      checkInOpensAt: opensAt !== null && c.now < opensAt ? new Date(opensAt).toISOString() : null,
      placeProof: c.s.placeProof?.length ? c.s.placeProof : ['GPS'],
      offsiteCheckIn: c.s.offsiteCheckIn ?? 'APPROVAL',
      offsiteWaiting: !!r.offsiteWaiting,
      earlyStart: r.earlyStart ?? null,
      overtimeHeld: r.overtimeHeld ?? null,
      faceStatus: c.s.identityCheck === 'FACE' || c.s.identityCheck === 'BOTH' ? await this.faceStatusOf(c.p.id) : undefined,
    };
  }

  /** The person's face registration: APPROVED when one is approved, else the latest one's status. */
  async faceStatusOf(objectId: string): Promise<FaceStatus> {
    const rows = await this.prisma.faceProfile.findMany({ where: { objectId, status: { in: ['APPROVED', 'PENDING', 'REJECTED'] } }, orderBy: { createdAt: 'desc' }, select: { status: true }, take: 5 });
    if (rows.some((x) => x.status === 'APPROVED')) return 'APPROVED';
    return (rows[0]?.status as FaceStatus | undefined) ?? 'NONE';
  }

  /**
   * Check In / Check Out button (when the company has them on): only at one of the person's work sites (the phone's
   * accuracy, up to 75 m, is allowed for), or anywhere on an approved work-from-home / on-tour day.
   */
  async phonePunch(deviceId: string, b: PhonePunchInput): Promise<PhoneAttendanceDto> {
    const c = await this.coveredPerson(deviceId);
    if (!c) throw new NotFoundException('Attendance is not on for this phone');
    const mode = modeOf(c.s, c.p.id, c.p.branchId);
    if (!c.s.checkInButtons && !PUNCH_MODES.includes(mode)) throw new ForbiddenException('Check In / Check Out buttons are not switched on for your company');
    const row = await this.phoneRow(c);
    const last = row.punches?.[row.punches.length - 1];
    const checkedIn = last?.kind === 'IN' && !row.noCheckOut;
    if (b.kind === 'IN' && checkedIn) throw new ConflictException('You are already checked in');
    if (b.kind === 'OUT' && !checkedIn) throw new ConflictException('Check in first');
    if (b.kind === 'IN' && c.s.checkInOpensMin != null) {
      const shift = shiftOf(c.s, c.p.id, c.p.branchId);
      const opensMin = shift.startMin - c.s.checkInOpensMin;
      const opens = zonedTimeToUtc(c.day, Math.floor(shift.startMin / 60), shift.startMin % 60, c.tz) - c.s.checkInOpensMin * 60_000;
      if (c.now < opens && row.status !== 'DAY_OFF') throw new BadRequestException(`Check In opens at ${String(Math.floor(((opensMin + 1440) % 1440) / 60)).padStart(2, '0')}:${String(((opensMin % 60) + 60) % 60).padStart(2, '0')}`);
    }
    // Face match (FACE / BOTH): the phone sends the ticket from its face check just before the press.
    let face: { faceOk: boolean | null; faceScore: number | null; photoKey: string | null } = { faceOk: null, faceScore: null, photoKey: null };
    if (c.s.identityCheck === 'FACE' || c.s.identityCheck === 'BOTH') {
      const t = faceTicketCheck(b.faceTicket, deviceId, c.p.id, c.now);
      if ((c.s.faceAction ?? 'FLAG') === 'BLOCK' && !t?.ok) throw new BadRequestException({ message: t ? 'Your face did not match. Try again in good light, or ask your admin.' : 'Take the face check first', code: 'FACE' });
      face = { faceOk: t ? t.ok : false, faceScore: t ? Math.round(t.score * 1000) / 1000 : null, photoKey: t?.photoKey ?? null };
    }
    let site: string | null = null;
    let via: PunchVia;
    let offsite: OffsiteStatus | null = null;
    let note: string | null = null;
    if (mode === 'FIELD') {
      // Field force: anywhere; the place is kept with the press.
      if (b.lat == null || b.lng == null) throw new BadRequestException('Turn on location to check in');
      site = row.wfh ? 'Work from home' : row.tour ? 'On tour' : 'On duty (field)';
      via = 'FIELD';
    } else if (row.wfh || row.tour) {
      site = row.wfh ? 'Work from home' : 'On tour';
      via = row.wfh ? 'WFH' : 'TOUR';
    } else {
      const placed = await this.placeOf(c, b);
      if (placed) ({ site, via } = placed);
      else if (b.kind === 'OUT') {
        // Checking out somewhere else is allowed (the place is kept and shown to the admin).
        site = 'Away from the work site';
        via = 'OFFSITE';
      } else if ((c.s.offsiteCheckIn ?? 'APPROVAL') === 'APPROVAL' && b.offsiteNote?.trim()) {
        site = 'Away from the work site';
        via = 'OFFSITE';
        offsite = 'PENDING';
        note = b.offsiteNote.trim().slice(0, 300);
      } else {
        const ways = c.s.placeProof?.length ? c.s.placeProof : ['GPS'];
        const how = ways.includes('QR') && !ways.includes('GPS') ? 'Scan the QR code at the office to check in.' : ways.includes('WIFI') && !ways.includes('GPS') ? 'Connect to the office Wi-Fi to check in.' : 'Check in when you get there.';
        if (b.lat == null && b.lng == null && ways.includes('GPS') && !b.qr && !b.wifi) throw new BadRequestException('Turn on location to check in');
        throw new BadRequestException({ message: `You are not at your work site. ${how}`, code: (c.s.offsiteCheckIn ?? 'APPROVAL') === 'APPROVAL' ? 'OFFSITE' : 'NOT_AT_SITE' });
      }
    }
    await this.prisma.attendancePunch.create({ data: { companyId: c.companyId, objectId: c.p.id, day: c.day, kind: b.kind, at: new Date(c.now), lat: b.lat ?? null, lng: b.lng ?? null, accM: b.accuracyM ?? null, site, via, offsite, note, ...face } });
    if (offsite === 'PENDING') await this.raiseFor(c.companyId, c.p, 'ATTENDANCE_REQUEST', `Checked in away from the work site. Reason: ${note}`, c.now).catch(() => undefined);
    if (face.faceOk === false) await this.raiseFor(c.companyId, c.p, 'ATTENDANCE_REQUEST', `${b.kind === 'IN' ? 'Checked in' : 'Checked out'} but the face did not match`, c.now).catch(() => undefined);
    return this.phoneStatus(deviceId);
  }

  /** Where the press is accepted: the rotating QR code, the office Wi-Fi or GPS inside a work site (what's ticked). */
  private async placeOf(c: NonNullable<Awaited<ReturnType<AttendanceService['coveredPerson']>>>, b: PhonePunchInput): Promise<{ site: string; via: PunchVia } | null> {
    const ways = c.s.placeProof?.length ? c.s.placeProof : ['GPS'];
    if (ways.includes('QR') && b.qr) {
      const q = qrCheck(b.qr, c.companyId, c.now);
      if (!q) throw new BadRequestException('This QR code has expired or is not from your company. Scan the code on the office screen again.');
      if (siteCountsFor(c.s, c.p.id, c.p.branchId, q.branchId)) {
        const branch = q.branchId ? await this.prisma.branch.findFirst({ where: { id: q.branchId, companyId: c.companyId }, select: { name: true } }) : null;
        return { site: branch ? `${branch.name} (QR code)` : 'Office QR code', via: 'QR' };
      }
    }
    if (ways.includes('WIFI') && b.wifi) {
      const key = wifiNameKey(b.wifi);
      const w = (c.s.officeWifi ?? []).find((x) => wifiNameKey(x.name) === key && siteCountsFor(c.s, c.p.id, c.p.branchId, x.branchId ?? null));
      if (key && w) return { site: `Office Wi-Fi (${w.name})`, via: 'WIFI' };
    }
    if (ways.includes('GPS') && b.lat != null && b.lng != null) {
      const fences = c.s.geofenceIds.length ? await this.prisma.geofence.findMany({ where: { id: { in: c.s.geofenceIds } }, select: { name: true, branchId: true, geometry: true } }) : [];
      const slack = GEOFENCE_BUFFER_M + Math.min(Math.max(b.accuracyM ?? 0, 0), 75);
      const hit = fences.find((g) => siteCountsFor(c.s, c.p.id, c.p.branchId, g.branchId) && signedDistanceM(g.geometry as unknown as GeofenceGeometry, b.lat!, b.lng!) <= slack);
      if (hit) return { site: hit.name, via: 'GPS' };
    }
    return null;
  }

  // ───────────── off-site Check In, office QR code, punch photos (web) ─────────────

  /** The admin approves (counted) or rejects (not counted) a Check In away from the work site. */
  async decidePunch(ctx: AuthContext, id: string, approve: boolean): Promise<AttendanceRowDto> {
    const p = await this.prisma.attendancePunch.findFirst({ where: { id, companyId: ctx.companyId }, select: { id: true, objectId: true, day: true, offsite: true } });
    if (!p || !p.offsite) throw new NotFoundException('No off-site Check In to decide');
    await this.prisma.attendancePunch.update({ where: { id }, data: { offsite: approve ? 'APPROVED' : 'REJECTED', decidedById: ctx.userId, decidedAt: new Date() } });
    await this.audit.record(ctx, { action: 'UPDATE', entity: 'AttendancePunch', entityId: id, before: { offsite: p.offsite }, after: { offsite: approve ? 'APPROVED' : 'REJECTED' } });
    const day = await this.day(ctx, p.day);
    const row = day.rows.find((r) => r.objectId === p.objectId);
    if (!row) throw new NotFoundException('Person not found');
    return row;
  }

  /** The rotating Check In QR code for the office screen (SVG), for one branch or all. */
  async qrCode(ctx: AuthContext, branchId?: string): Promise<{ svg: string; expiresAt: string; branch: string | null; refreshMs: number }> {
    const branch = branchId ? await this.prisma.branch.findFirst({ where: { id: branchId, companyId: ctx.companyId }, select: { id: true, name: true } }) : null;
    if (branchId && !branch) throw new BadRequestException('Choose one of your branches');
    const now = Date.now();
    const { code, expiresAt } = qrCodeFor(ctx.companyId, branch?.id ?? null, now);
    const svg = await QRCode.toString(code, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return { svg, expiresAt: new Date(expiresAt).toISOString(), branch: branch?.name ?? null, refreshMs: Math.max(2_000, expiresAt - now) };
  }

  /** The face photo taken at a Check In / Out. */
  async punchPhoto(ctx: AuthContext, id: string): Promise<StreamableFile> {
    const p = await this.prisma.attendancePunch.findFirst({ where: { id, companyId: ctx.companyId }, select: { photoKey: true } });
    if (!p?.photoKey || !/^[\w/-]+\.jpg$/.test(p.photoKey)) throw new NotFoundException('No photo');
    return new StreamableFile(createReadStream(join(FACES_DIR, p.photoKey)), { type: 'image/jpeg', disposition: 'inline' });
  }

  /** Company holidays from today for the phone's person (their branch and company-wide), at most 20. */
  async phoneHolidays(deviceId: string): Promise<PhoneHolidaysDto> {
    const c = await this.coveredPerson(deviceId);
    if (!c) return { holidays: [] };
    const rows = await this.prisma.companyHoliday.findMany({ where: { companyId: c.companyId, day: { gte: c.day }, OR: [{ branchId: null }, ...(c.p.branchId ? [{ branchId: c.p.branchId }] : [])] }, orderBy: { day: 'asc' }, take: 20, select: { day: true, name: true } });
    return { holidays: rows };
  }

  // ───────────── company holidays (web) ─────────────

  async holidays(ctx: AuthContext, year?: string): Promise<CompanyHolidayDto[]> {
    const y = year && /^\d{4}$/.test(year) ? year : String(new Date().getUTCFullYear());
    const rows = await this.prisma.companyHoliday.findMany({ where: { companyId: ctx.companyId, day: { gte: `${y}-01-01`, lte: `${y}-12-31` } }, orderBy: { day: 'asc' } });
    const branchIds = [...new Set(rows.map((r) => r.branchId).filter((x): x is string => !!x))];
    const branches = branchIds.length ? await this.prisma.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true } }) : [];
    const name = new Map(branches.map((b) => [b.id, b.name]));
    return rows.map((r) => ({ id: r.id, day: r.day, name: r.name, branchId: r.branchId, branchName: r.branchId ? (name.get(r.branchId) ?? null) : null }));
  }

  async addHoliday(ctx: AuthContext, b: { day: string; name: string; branchId?: string | null }): Promise<CompanyHolidayDto> {
    const error = holidayError(b);
    if (error) throw new BadRequestException(error);
    if (b.branchId && !(await this.prisma.branch.findFirst({ where: { id: b.branchId, companyId: ctx.companyId }, select: { id: true } }))) throw new BadRequestException('Choose one of your branches');
    const clash = await this.prisma.companyHoliday.findFirst({ where: { companyId: ctx.companyId, day: b.day, branchId: b.branchId ?? null } });
    if (clash) throw new ConflictException(`${b.day} is already a holiday (${clash.name})`);
    const r = await this.prisma.companyHoliday.create({ data: { companyId: ctx.companyId, day: b.day, name: b.name.trim(), branchId: b.branchId ?? null } });
    await this.audit.record(ctx, { action: 'CREATE', entity: 'CompanyHoliday', entityId: r.id, after: { day: r.day, name: r.name, branchId: r.branchId } });
    await this.reworkHoliday(ctx.companyId, r.day);
    return (await this.holidays(ctx, r.day.slice(0, 4))).find((x) => x.id === r.id)!;
  }

  async removeHoliday(ctx: AuthContext, id: string): Promise<void> {
    const r = await this.prisma.companyHoliday.findFirst({ where: { id, companyId: ctx.companyId } });
    if (!r) throw new NotFoundException('Holiday not found');
    await this.prisma.companyHoliday.delete({ where: { id } });
    await this.audit.record(ctx, { action: 'DELETE', entity: 'CompanyHoliday', entityId: id, before: { day: r.day, name: r.name, branchId: r.branchId } });
    await this.reworkHoliday(ctx.companyId, r.day);
  }

  /** A holiday added or removed for a past day: work that day out again for everyone. */
  private async reworkHoliday(companyId: string, day: string): Promise<void> {
    const tz = await this.tz(companyId);
    if (day >= localDayKey(Date.now(), tz)) return;
    const people = await this.prisma.attendanceDay.findMany({ where: { companyId, day }, select: { objectId: true } });
    for (const p of people) await this.reworkSavedDays(companyId, p.objectId, day, day);
  }

  /**
   * The employee's own month for the Tracker calendar: one row per day from the 1st to today (or the month end for a
   * past month), from saved days where they exist. At most the current and the 3 months before.
   */
  async phoneMonth(deviceId: string, month?: string): Promise<PhoneAttendanceMonthDto> {
    const c = await this.coveredPerson(deviceId);
    const current = (c?.day ?? new Date().toISOString().slice(0, 10)).slice(0, 7);
    const m = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : current;
    const empty: PhoneAttendanceMonthDto = { enabled: false, month: m, days: [], totals: { present: 0, late: 0, halfDay: 0, absent: 0 } };
    if (!c) return empty;
    const [cy, cm] = current.split('-').map(Number);
    const [y, mo] = m.split('-').map(Number);
    const back = (cy - y) * 12 + (cm - mo);
    if (back < 0 || back > 3) throw new BadRequestException('Choose this month or one of the 3 before it');
    const last = `${m}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0')}`;
    const end = last < c.day ? last : c.day;
    const days: PhoneAttendanceMonthDto['days'] = [];
    // Correction requests still waiting, so the calendar can say "waiting for manager" on those days.
    const waiting = await this.prisma.attendanceRequest.findMany({
      where: { objectId: c.p.id, kind: 'CORRECTION', status: 'PENDING', fromDay: { lte: end }, toDay: { gte: `${m}-01` } },
      select: { fromDay: true, toDay: true },
    });
    const isWaiting = (d: string) => waiting.some((w) => w.fromDay <= d && w.toDay >= d);
    for (let d = `${m}-01`; d <= end; d = addDays(d, 1)) {
      const r = (await this.compute(c.companyId, c.s, [c.p], d, c.tz, c.now))[0];
      if (!r) continue;
      days.push({
        day: d,
        status: r.status,
        halfDay: r.halfDay,
        workedMin: r.workedMin,
        lateMin: r.lateMin,
        leave: r.leave?.name ?? null,
        leaveHalf: r.leave?.half ?? null,
        wfh: !!r.wfh,
        holiday: r.holiday ?? null,
        tour: !!r.tour,
        // Tap-a-day details (v1.45.0).
        firstIn: r.firstIn,
        lastOut: r.lastOut,
        site: r.site,
        shift: r.shift || null,
        earlyMin: r.earlyMin,
        permissionMin: r.permissionMin ?? 0,
        onDutyMin: r.onDutyMin ?? 0,
        officialMin: r.officialMin,
        personalMin: r.personalMin,
        unexplainedMin: r.unexplainedMin,
        corrected: r.corrected || !!r.correctedByRequest,
        correctionWaiting: isWaiting(d),
      });
    }
    const totals = { present: 0, late: 0, halfDay: 0, absent: 0, leave: 0, wfh: 0, holiday: 0 };
    for (const d of days) {
      if (d.wfh) totals.wfh++;
      if (d.holiday) totals.holiday++;
      if (d.leave && !d.leaveHalf && d.status === 'DAY_OFF') totals.leave++;
      else if (d.leave && d.leaveHalf) totals.leave += 0.5;
      if (d.halfDay) totals.halfDay++;
      else if (d.status === 'PRESENT') totals.present++;
      else if (d.status === 'LATE') totals.late++;
      else if (d.status === 'ABSENT') totals.absent++;
    }
    return { enabled: true, month: m, days, totals };
  }

  /** The notification today's state calls for, for the answer to a position upload. */
  async phoneNotice(deviceId: string): Promise<PhoneAttention | null> {
    const c = await this.coveredPerson(deviceId);
    if (!c) return null;
    const p = localParts(c.now, c.tz);
    const hhmm = (iso: string) => {
      const q = localParts(Date.parse(iso), c.tz);
      return `${String(q.hour).padStart(2, '0')}:${String(q.minute).padStart(2, '0')}`;
    };
    const base = phoneAttention(await this.phoneStatus(deviceId), c.day, { nowMin: p.hour * 60 + p.minute, hhmm });
    if (base && !base.id.startsWith('summary:')) return base;
    return (await this.requestNotice(c.p.id, c.now, c.s.requests ?? policyOf(null))) ?? base;
  }

  /** A decision on one of the employee's requests not yet sent to the phone (last 3 days), marked as sent. */
  private async requestNotice(objectId: string, now: number, policy: AttendanceRequestPolicy): Promise<PhoneAttention | null> {
    const r = await this.prisma.attendanceRequest.findFirst({
      where: { objectId, status: { in: ['APPROVED', 'REJECTED'] }, phoneNotifiedAt: null, decidedAt: { gte: new Date(now - 3 * 86_400_000) } },
      orderBy: { decidedAt: 'desc' },
    });
    if (!r) return null;
    await this.prisma.attendanceRequest.update({ where: { id: r.id }, data: { phoneNotifiedAt: new Date(now) } });
    const what = r.kind !== 'LEAVE' ? (REQUEST_KIND_LABELS[r.kind as AttendanceRequestKind] ?? r.kind) : (policy.leaveTypes.find((t) => t.id === r.leaveTypeId)?.name ?? 'Leave');
    const when = requestDaysLabel(r.fromDay, r.toDay);
    const title = r.status === 'APPROVED' ? (r.createdById ? `${what} added by your administrator` : `${what} approved`) : `${what} not approved`;
    return { id: `request:${r.id}:${r.status}`, title, text: r.decisionNote ? `${when}: ${r.decisionNote}` : `${when}. Open VeeTrax Tracker to see your requests.` };
  }

  /** The employee's answer about today's time outside. It counts until an admin decides otherwise. */
  async phoneAnswer(deviceId: string, b: { leftAt: string; kind: 'OFFICIAL' | 'PERSONAL'; note?: string }): Promise<PhoneAttendanceDto> {
    const leftAt = new Date(b.leftAt);
    if (Number.isNaN(leftAt.getTime())) throw new BadRequestException('Invalid time');
    const c = await this.coveredPerson(deviceId);
    if (!c) throw new NotFoundException('Attendance is off for this phone');
    const r = await this.phoneRow(c);
    if (!r.outings.some((o) => o.leftAt === leftAt.toISOString())) throw new BadRequestException('This time outside is no longer listed');
    const key = { objectId_leftAt: { objectId: c.p.id, leftAt } };
    const existing = await this.prisma.attendanceOuting.findUnique({ where: key });
    if (existing?.decidedById) throw new ConflictException('Your administrator has already decided this');
    const data = { kind: b.kind, employeeKind: b.kind, employeeNote: b.note?.trim() || null, employeeAt: new Date(c.now) };
    await this.prisma.attendanceOuting.upsert({ where: key, create: { companyId: c.companyId, objectId: c.p.id, leftAt, ...data }, update: data });
    return this.phoneStatus(deviceId);
  }

  /** Today's check-in selfie. Only while inside the work site, so it shows the person there. */
  async phoneSelfie(deviceId: string, file: { buffer: Buffer; mimetype?: string } | undefined): Promise<PhoneAttendanceDto> {
    const c = await this.coveredPerson(deviceId);
    if (!c) throw new BadRequestException('A selfie is not needed');
    const r = await this.phoneRow(c);
    if (!c.s.selfieRequired && !r.wfh) throw new BadRequestException('A selfie is not needed');
    if (!file?.buffer?.length) throw new BadRequestException('Take a photo');
    if (file.buffer.length > SELFIE_MAX_BYTES) throw new BadRequestException('The photo is larger than 8 MB');
    const mime = (file.mimetype ?? '').toLowerCase();
    const type = SELFIE_TYPES[mime];
    if (!type || !type.sig(file.buffer)) throw new BadRequestException('Upload a photo (JPEG, PNG, WebP)');
    // Work from home: the selfie is the check-in, taken wherever the employee works today.
    if (r.state !== 'INSIDE' && !r.wfh) throw new BadRequestException('Take the selfie at your work site');
    const dir = join(SELFIE_DIR, c.companyId);
    await mkdir(dir, { recursive: true });
    const key = { objectId_day: { objectId: c.p.id, day: c.day } };
    const previous = await this.prisma.attendanceSelfie.findUnique({ where: key, select: { path: true } });
    // The phone uploads positions every few seconds, so its latest one is where the photo was taken.
    const at = await this.prisma.position.findFirst({ where: { deviceId, valid: true, fixTime: { lte: new Date(c.now) } }, orderBy: { fixTime: 'desc' }, select: { lat: true, lng: true } });
    const address = at ? await this.geocoding?.reverse(at.lat, at.lng).catch(() => null) : null;
    // Name, server time, address and coordinates burnt into the photo: they can't be changed on the phone and stay with
    // the photo wherever it goes. If drawing fails the photo is kept as it came; a check-in is never lost to the stamp.
    const when = new Intl.DateTimeFormat('en-IN', { timeZone: c.tz, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }).format(c.now);
    const stamped = await stampSelfie(file.buffer, { name: c.p.name, when, address: address ?? null, lat: at?.lat ?? null, lng: at?.lng ?? null }).catch((e: Error) => {
      this.logger.warn(`Selfie of ${c.p.id} kept unstamped: ${e.message}`);
      return null;
    });
    const path = join(dir, `${c.p.id}-${c.day}-${randomUUID()}.${stamped ? 'jpg' : type.ext}`);
    await writeFile(path, stamped ?? file.buffer);
    const data = { takenAt: new Date(c.now), path, type: stamped ? 'image/jpeg' : mime, lat: at?.lat ?? null, lng: at?.lng ?? null, address: address ?? null };
    await this.prisma.attendanceSelfie.upsert({ where: key, create: { companyId: c.companyId, objectId: c.p.id, day: c.day, ...data }, update: data });
    if (previous) await unlink(previous.path).catch(() => undefined);
    return this.phoneStatus(deviceId);
  }

  /** Today's check-in video (10 s), after the photo. Only while inside the work site, like the photo. */
  async phoneVideo(deviceId: string, file: { buffer: Buffer; mimetype?: string } | undefined): Promise<PhoneAttendanceDto> {
    const c = await this.coveredPerson(deviceId);
    if (!c?.s.selfieRequired || (c.s.checkInProof ?? 'PHOTO') === 'PHOTO') throw new BadRequestException('A video is not needed');
    if (!file?.buffer?.length) throw new BadRequestException('Record a video');
    if (file.buffer.length > VIDEO_MAX_BYTES) throw new BadRequestException('The video is larger than 30 MB');
    const mime = (file.mimetype ?? '').toLowerCase();
    const ext = VIDEO_TYPES[mime];
    if (!ext || !isIsoVideo(file.buffer)) throw new BadRequestException('Upload a video (MP4)');
    const key = { objectId_day: { objectId: c.p.id, day: c.day } };
    const row = await this.prisma.attendanceSelfie.findUnique({ where: key, select: { videoPath: true } });
    if (!row) throw new BadRequestException('Send the check-in photo first');
    const r = await this.phoneRow(c);
    if (r.state !== 'INSIDE') throw new BadRequestException('Record the video at your work site');
    const dir = join(SELFIE_DIR, c.companyId);
    await mkdir(dir, { recursive: true });
    const path = join(dir, `${c.p.id}-${c.day}-${randomUUID()}.${ext}`);
    await writeFile(path, file.buffer);
    await this.prisma.attendanceSelfie.update({ where: key, data: { videoPath: path, videoType: mime, videoAt: new Date(c.now) } });
    if (row.videoPath) await unlink(row.videoPath).catch(() => undefined);
    return this.phoneStatus(deviceId);
  }

  /** The check-in video of a day, for those who can see that person's attendance. */
  async video(ctx: AuthContext, objectId: string, day: string): Promise<StreamableFile> {
    if (!isDayKey(day)) throw new BadRequestException('Choose a valid date');
    const s = await this.settings(ctx.companyId);
    await this.person(ctx, s, objectId);
    const row = await this.prisma.attendanceSelfie.findUnique({ where: { objectId_day: { objectId, day } }, select: { videoPath: true, videoType: true } });
    const info = row?.videoPath ? await stat(row.videoPath).catch(() => null) : null;
    if (!row?.videoPath || !info) throw new NotFoundException('No video for this day');
    return new StreamableFile(createReadStream(row.videoPath), { type: row.videoType ?? 'video/mp4', length: info.size, disposition: 'inline' });
  }

  /** The selfie of a day, for those who can see that person's attendance. */
  async selfie(ctx: AuthContext, objectId: string, day: string): Promise<StreamableFile> {
    if (!isDayKey(day)) throw new BadRequestException('Choose a valid date');
    const s = await this.settings(ctx.companyId);
    await this.person(ctx, s, objectId);
    const row = await this.prisma.attendanceSelfie.findUnique({ where: { objectId_day: { objectId, day } } });
    const info = row ? await stat(row.path).catch(() => null) : null;
    if (!row || !info) throw new NotFoundException('No selfie for this day');
    return new StreamableFile(createReadStream(row.path), { type: row.type, length: info.size, disposition: 'inline' });
  }

  /** Selfies are personal data: older ones are deleted, file and row. */
  async removeOldSelfies(now: number): Promise<number> {
    const rows = await this.prisma.attendanceSelfie.findMany({ where: { takenAt: { lt: new Date(now - ATTENDANCE_SELFIE_KEEP_DAYS * 86_400_000) } }, select: { objectId: true, day: true, path: true, videoPath: true }, take: 500 });
    for (const r of rows) {
      await unlink(r.path).catch(() => undefined);
      if (r.videoPath) await unlink(r.videoPath).catch(() => undefined);
      await this.prisma.attendanceSelfie.delete({ where: { objectId_day: { objectId: r.objectId, day: r.day } } });
    }
    return rows.length;
  }

  /**
   * Face data follows the privacy policy: Check In face photos go after the same days as selfies, and a person's
   * face registrations go 30 days after the person is switched off, or at once when the person is deleted.
   */
  async removeOldFaceData(now: number): Promise<number> {
    const old = new Date(now - ATTENDANCE_SELFIE_KEEP_DAYS * 86_400_000);
    const punches = await this.prisma.attendancePunch.findMany({ where: { photoKey: { not: null }, at: { lt: old } }, select: { id: true, photoKey: true }, take: 500 });
    for (const p of punches) {
      await unlink(join(FACES_DIR, p.photoKey!)).catch(() => undefined);
      await this.prisma.attendancePunch.update({ where: { id: p.id }, data: { photoKey: null } });
    }
    // Staff switched off (left the company) for 30 days: their face registrations go.
    const gone = await this.prisma.faceProfile.findMany({ where: { object: { isActive: false, updatedAt: { lt: new Date(now - 30 * 86_400_000) } } }, select: { id: true, photoKey: true }, take: 500 });
    for (const g of gone) {
      await unlink(join(FACES_DIR, g.photoKey)).catch(() => undefined);
      await this.prisma.faceProfile.delete({ where: { id: g.id } });
    }
    // A deleted person loses the rows by cascade; their photo files are swept here.
    const files = await readdir(join(FACES_DIR, 'profiles')).catch(() => [] as string[]);
    const kept = new Set((await this.prisma.faceProfile.findMany({ select: { photoKey: true } })).map((p) => p.photoKey));
    let swept = 0;
    for (const name of files) {
      if (kept.has(`profiles/${name}`)) continue;
      // A file written moments ago may not have its row yet.
      const info = await stat(join(FACES_DIR, 'profiles', name)).catch(() => null);
      if (!info || now - info.mtimeMs < 3_600_000) continue;
      await unlink(join(FACES_DIR, 'profiles', name)).catch(() => undefined);
      swept++;
    }
    return punches.length + gone.length + swept;
  }

  // ───────────── job ─────────────

  @Interval(60_000)
  async tick(): Promise<void> {
    if (this.running || (process.env.ATTENDANCE_JOB ?? 'on').toLowerCase() === 'off') return;
    this.running = true;
    let locked = false;
    try {
      locked = (await this.redis.client.set(JOB_LOCK, this.instance, 'PX', 4 * 60_000, 'NX')) === 'OK';
      if (locked) {
        const now = Date.now();
        await this.run(now);
        // Hourly, across instances and restarts.
        const hour = Math.floor(now / 3_600_000);
        if ((await this.redis.client.set(`vt:attendance:saved:${hour}`, '1', 'EX', 7200, 'NX')) === 'OK') {
          await this.saveFinishedDays(now);
          await this.removeOldSelfies(now);
          await this.removeOldFaceData(now);
        }
      }
    } catch (error) {
      this.logger.error(`Attendance job failed: ${(error as Error).message}`);
    } finally {
      if (locked) await this.redis.client.eval(RELEASE_LOCK, 1, JOB_LOCK, this.instance).catch(() => undefined);
      this.running = false;
    }
  }

  /** Saves the figures of the last few finished days with the rules that applied. */
  async saveFinishedDays(now: number): Promise<number> {
    const companies = await this.prisma.attendanceSettings.findMany({ where: { enabled: true }, select: { companyId: true } });
    let saved = 0;
    for (const { companyId } of companies) {
      const s = await this.settings(companyId);
      const tz = await this.tz(companyId);
      const staff = await this.staff(companyId, s);
      const today = localDayKey(now, tz);
      for (let back = 1; back <= SAVE_DAYS_BACK; back++) {
        const day = addDays(today, -back);
        const rows = await this.workOut(companyId, s, staff, day, tz, now, await this.savedDays(staff, day));
        for (const [objectId, { row, rules }] of rows) {
          await this.saveDay(companyId, objectId, day, row, rules);
          saved++;
        }
      }
    }
    return saved;
  }

  /** Raises the attendance alerts of the running day, once per person per day (per outing for those about leaving). */
  async run(now: number): Promise<number> {
    const companies = await this.prisma.attendanceSettings.findMany({ where: { enabled: true }, select: { companyId: true } });
    let raised = 0;
    for (const { companyId } of companies) {
      const s = await this.settings(companyId);
      const tz = await this.tz(companyId);
      const day = localDayKey(now, tz);
      const staff = await this.staff(companyId, s);
      const rows = await this.workOut(companyId, s, staff, day, tz, now, await this.savedDays(staff, day), false);
      const clock = new Intl.DateTimeFormat('en-IN', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
      for (const p of staff) {
        const r = rows.get(p.id)?.row;
        if (!r) continue;
        const claim = async (key: string) => (await this.redis.client.set(key, '1', 'EX', ALERT_CLAIM_SEC, 'NX')) === 'OK';
        if (r.status === 'NOT_ARRIVED' || (r.status === 'ABSENT' && !r.firstIn)) {
          const type = r.status === 'NOT_ARRIVED' ? 'ATTENDANCE_NOT_ARRIVED' : 'ATTENDANCE_ABSENT';
          if (!(await claim(`vt:attendance:${type}:${r.objectId}:${day}`))) continue;
          const message = r.wfh
            ? type === 'ATTENDANCE_ABSENT' ? 'Working from home: no check-in selfie today' : `Working from home: no check-in selfie ${s.graceMin} min after the start time`
            : type === 'ATTENDANCE_ABSENT' ? 'Did not come to any work site today' : `Not at a work site ${s.graceMin} min after the start time`;
          await this.raise(companyId, p, type, message, now, null);
          raised++;
          continue;
        }
        // Time outside only matters on a working day while the shift runs, and not once it is approved.
        const out = r.outings[r.outings.length - 1];
        if (r.status === 'DAY_OFF' || r.state !== 'OUT' || !out || out.returnedAt !== null || out.kind === 'OFFICIAL' || out.auto === 'PERMISSION' || out.auto === 'CHECKED_OUT') continue;
        const left = clock.format(new Date(out.leftAt));
        const where = out.site ?? 'the work site';
        if (await claim(`vt:attendance:ATTENDANCE_LEFT_SITE:${r.objectId}:${out.leftAt}`)) {
          await this.raise(companyId, p, 'ATTENDANCE_LEFT_SITE', `Left ${where} at ${left} during the shift`, now, out.fix);
          raised++;
        }
        if (s.outReminderMin > 0 && out.kind === 'UNEXPLAINED' && out.minutes >= s.outReminderMin && (await claim(`vt:attendance:ATTENDANCE_STILL_OUT:${r.objectId}:${out.leftAt}`))) {
          await this.raise(companyId, p, 'ATTENDANCE_STILL_OUT', `Still away from ${where} since ${left} (${out.minutes} min)`, now, out.fix);
          raised++;
        }
      }
    }
    if (raised) this.logger.log(`Attendance: ${raised} alert(s) raised`);
    return raised;
  }

  /** An attendance alert through the normal pipeline (alert row, live channel, notifier). */
  async raiseFor(companyId: string, p: Pick<Staff, 'id' | 'name' | 'plateNumber' | 'branchId' | 'deviceId'>, type: AlertType, message: string, now = Date.now()): Promise<void> {
    await this.raise(companyId, p as Staff, type, message, now, null);
  }

  private async raise(companyId: string, p: Staff, type: AlertType, message: string, now: number, at: AttendanceFix | null): Promise<void> {
    const id = randomUUID();
    const lat = at?.lat ?? null;
    const lng = at?.lng ?? null;
    await this.prisma.alert.create({ data: { id, companyId, objectId: p.id, deviceId: p.deviceId, type, severity: 'WARNING', message, lat, lng, data: {}, occurredAt: new Date(now), ackRequired: false } });
    const dto = pendingToDto({
      id,
      type,
      severity: 'WARNING',
      message,
      occurredAt: now,
      lat,
      lng,
      geofenceId: null,
      geofenceName: null,
      data: {},
      ackRequired: false,
      object: { objectId: p.id, companyId, branchId: p.branchId, name: p.name, plateNumber: p.plateNumber, deviceId: p.deviceId, speedLimitKph: null },
    });
    await this.redis.client
      .pipeline()
      .publish(RedisKeys.alertsChannel, JSON.stringify({ companyId, alert: dto }))
      .xadd(RedisKeys.notifyStream, 'MAXLEN', '~', NOTIFY_STREAM_MAXLEN, '*', 'alertId', id, 'companyId', companyId)
      .exec();
  }
}

/**
 * A visit left open although a later visit to the same site started (a lost exit, e.g. an old processor restart) is
 * not "still inside": it ended when the later one began. Without this, one stuck row keeps the person inside forever.
 */
export function staleOpenEnd(v: { geofenceId: string; enterTime: Date }, all: readonly { geofenceId: string; enterTime: Date }[]): number | null {
  let next: number | null = null;
  for (const w of all) {
    const t = w.enterTime.getTime();
    if (w.geofenceId === v.geofenceId && t > v.enterTime.getTime() && (next === null || t < next)) next = t;
  }
  return next;
}
