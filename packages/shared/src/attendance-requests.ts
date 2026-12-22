/**
 * Staff requests in the Tracker app: leave (whole days or a half day), work from home and permission (a few hours on
 * one day). The company admin approves or rejects them; only approved requests change attendance. Leave types and
 * their yearly days are set by the company.
 */
import { addDays, daysBetween } from './documents';

/**
 * LEAVE (days), WFH (days), PERMISSION (hours on one day, personal), ON_DUTY (hours on one day spent on work away from
 * the site: counted as worked), TOUR (days away on work: the whole shift counted) and CORRECTION (fix one day's in and
 * out time, e.g. the phone was off: the time between counts as worked).
 */
export type AttendanceRequestKind = 'LEAVE' | 'WFH' | 'PERMISSION' | 'ON_DUTY' | 'TOUR' | 'CORRECTION';
export const ATTENDANCE_REQUEST_KINDS: AttendanceRequestKind[] = ['LEAVE', 'WFH', 'PERMISSION', 'ON_DUTY', 'TOUR', 'CORRECTION'];
/** Kinds that cover days (fromDay–toDay); the others are a time range on one day. */
export const DAY_REQUEST_KINDS: AttendanceRequestKind[] = ['LEAVE', 'WFH', 'TOUR'];
export const REQUEST_KIND_LABELS: Record<AttendanceRequestKind, string> = { LEAVE: 'Leave', WFH: 'Work from home', PERMISSION: 'Permission', ON_DUTY: 'On duty', TOUR: 'On tour', CORRECTION: 'Attendance correction' };
export type AttendanceRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export const ATTENDANCE_REQUEST_STATUSES: AttendanceRequestStatus[] = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'];
/** Half-day leave: the first or the second half of the shift. */
export type LeaveHalf = 'FIRST' | 'SECOND';
export const LEAVE_HALVES: LeaveHalf[] = ['FIRST', 'SECOND'];

export interface LeaveTypeDto {
  /** Stable id: requests and adjustments refer to it. */
  id: string;
  name: string;
  /** Short code for reports, e.g. CL. */
  code: string;
  /** Days a leave year; null = no limit (e.g. loss of pay). Adjustments per person are added to it. */
  daysPerYear: number | null;
  /** Paid leave (loss of pay is not). */
  paid: boolean;
  halfDayAllowed: boolean;
  /** Off: staff can't ask for it; past requests stay. */
  active: boolean;
}

/**
 * The leave types most Indian companies use. Maternity (26 weeks by law) and paternity are there but off until the
 * company switches them on. Compensatory off starts at 0: the admin adds days to a person when they are earned.
 */
export const DEFAULT_LEAVE_TYPES: LeaveTypeDto[] = [
  { id: 'CL', code: 'CL', name: 'Casual leave', daysPerYear: 12, paid: true, halfDayAllowed: true, active: true },
  { id: 'SL', code: 'SL', name: 'Sick leave', daysPerYear: 12, paid: true, halfDayAllowed: true, active: true },
  { id: 'EL', code: 'EL', name: 'Earned leave', daysPerYear: 15, paid: true, halfDayAllowed: false, active: true },
  { id: 'CO', code: 'CO', name: 'Compensatory off', daysPerYear: 0, paid: true, halfDayAllowed: true, active: true },
  { id: 'LOP', code: 'LOP', name: 'Loss of pay', daysPerYear: null, paid: false, halfDayAllowed: true, active: true },
  { id: 'ML', code: 'ML', name: 'Maternity leave', daysPerYear: 182, paid: true, halfDayAllowed: false, active: false },
  { id: 'PL', code: 'PL', name: 'Paternity leave', daysPerYear: 5, paid: true, halfDayAllowed: false, active: false },
];

export interface AttendanceRequestPolicy {
  leaveOn: boolean;
  leaveTypes: LeaveTypeDto[];
  /** Month the leave year starts: 1 = January, 4 = April. */
  leaveYearStartMonth: number;
  wfhOn: boolean;
  /** Work from home days a month per person; 0 = no limit. */
  wfhMaxPerMonth: number;
  permissionOn: boolean;
  /** Permissions a month per person (pending and approved). */
  permissionMaxPerMonth: number;
  /** Longest permission, minutes. */
  permissionMaxMin: number;
  /** Staff may ask for leave or permission up to this many days back (e.g. sick leave after the day); 0 = today on. */
  backDays: number;
  /** On duty (hours away on work) and on tour (days away on work). Absent = on. */
  onDutyOn?: boolean;
  tourOn?: boolean;
  /** Attendance corrections (fix a past day's in / out time) and how many a month per person. Absent = on, 3. */
  correctionOn?: boolean;
  correctionMaxPerMonth?: number;
}

export const DEFAULT_REQUEST_POLICY: AttendanceRequestPolicy = {
  leaveOn: true,
  leaveTypes: DEFAULT_LEAVE_TYPES,
  leaveYearStartMonth: 1,
  wfhOn: true,
  wfhMaxPerMonth: 0,
  permissionOn: true,
  permissionMaxPerMonth: 2,
  permissionMaxMin: 120,
  backDays: 7,
  onDutyOn: true,
  tourOn: true,
  correctionOn: true,
  correctionMaxPerMonth: 3,
};

/** Longest request range: leave / work from home. */
export const REQUEST_MAX_DAYS = 62;
/** Admins may enter requests this far back (to record leave after the fact). */
export const REQUEST_ADMIN_BACK_DAYS = 92;

export interface AttendanceRequestDto {
  id: string;
  objectId: string;
  name: string;
  kind: AttendanceRequestKind;
  leaveTypeId: string | null;
  leaveTypeName: string | null;
  fromDay: string;
  toDay: string;
  half: LeaveHalf | null;
  fromMin: number | null;
  toMin: number | null;
  /** Working days (leave, work from home). */
  days: number;
  reason: string | null;
  status: AttendanceRequestStatus;
  createdAt: string;
  /** Entered by an admin (approved at once). */
  byAdmin: boolean;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
}

export interface LeaveBalanceDto {
  leaveTypeId: string;
  name: string;
  code: string;
  paid: boolean;
  /** Days a year; null = no limit. */
  perYear: number | null;
  /** Days added (or taken off) for this person this leave year. */
  adjusted: number;
  used: number;
  pending: number;
  /** perYear + adjusted − used; null = no limit. Pending requests are not taken off. */
  left: number | null;
}

export interface LeaveYear {
  /** YYYY-MM-DD */
  from: string;
  to: string;
  /** "2026" or "2026-27". */
  label: string;
}

export interface PersonLeaveBalancesDto {
  objectId: string;
  name: string;
  year: LeaveYear;
  balances: LeaveBalanceDto[];
}

/** GET /tracker/v1/attendance/requests: what the Tracker app needs for the Requests screen. */
export interface PhoneRequestsDto {
  enabled: boolean;
  today: string;
  leaveOn: boolean;
  wfhOn: boolean;
  permissionOn: boolean;
  permissionMaxMin: number;
  permissionMaxPerMonth: number;
  backDays: number;
  onDutyOn?: boolean;
  tourOn?: boolean;
  correctionOn?: boolean;
  correctionMaxPerMonth?: number;
  /** Active leave types with this person's balance. */
  leaveTypes: (LeaveTypeDto & { left: number | null })[];
  year: LeaveYear | null;
  balances: LeaveBalanceDto[];
  /** Recent and coming requests, newest first. */
  requests: AttendanceRequestDto[];
}

/** The leave year a day falls in. */
export function leaveYearOf(day: string, startMonth: number): LeaveYear {
  const m = Math.min(12, Math.max(1, Math.round(startMonth) || 1));
  const y = Number(day.slice(0, 4));
  const startYear = Number(day.slice(5, 7)) >= m ? y : y - 1;
  const from = `${startYear}-${String(m).padStart(2, '0')}-01`;
  const next = m === 1 ? `${startYear + 1}-01-01` : `${startYear + 1}-${String(m).padStart(2, '0')}-01`;
  return { from, to: addDays(next, -1), label: m === 1 ? String(startYear) : `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}` };
}

/** Working days from `from` to `to` (inclusive) for a shift's days (0 = Sunday … 6 = Saturday); a half day counts 0.5. */
export function workingDaysIn(from: string, to: string, workingDays: readonly number[], half: LeaveHalf | null = null): number {
  if (to < from) return 0;
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (workingDays.includes(new Date(`${d}T12:00:00Z`).getUTCDay())) n++;
  return half && from === to ? n * 0.5 : n;
}

/** The shift with a half day off: FIRST moves the start to the middle, SECOND the end. */
export function halfShift(startMin: number, endMin: number, half: LeaveHalf): { startMin: number; endMin: number } {
  const mid = startMin + Math.floor((endMin - startMin) / 2);
  return half === 'FIRST' ? { startMin: mid, endMin } : { startMin, endMin: mid };
}

/**
 * The shift with approved permissions: one at the start moves the start to its end (coming late is excused), one at
 * the end moves the end to its start; others leave the shift as it is and are returned as excused time.
 */
export function shiftWithPermissions(startMin: number, endMin: number, permissions: readonly { fromMin: number; toMin: number }[]): { startMin: number; endMin: number; excused: { fromMin: number; toMin: number }[] } {
  let start = startMin;
  let end = endMin;
  const excused: { fromMin: number; toMin: number }[] = [];
  for (const p of [...permissions].sort((a, b) => a.fromMin - b.fromMin)) {
    if (p.toMin <= p.fromMin) continue;
    if (p.fromMin <= start && p.toMin > start) start = Math.min(p.toMin, end);
    else if (p.fromMin < end && p.toMin >= end) end = Math.max(p.fromMin, start);
    else if (p.fromMin > start && p.toMin < end) excused.push({ fromMin: p.fromMin, toMin: p.toMin });
  }
  return { startMin: start, endMin: end, excused };
}

/** Do two day ranges share a day? */
export const daysOverlap = (a: { fromDay: string; toDay: string }, b: { fromDay: string; toDay: string }) => a.fromDay <= b.toDay && b.fromDay <= a.toDay;

export function requestPolicyError(p: AttendanceRequestPolicy): string | null {
  if (!Number.isInteger(p.leaveYearStartMonth) || p.leaveYearStartMonth < 1 || p.leaveYearStartMonth > 12) return 'Choose the month the leave year starts';
  if (!Number.isInteger(p.wfhMaxPerMonth) || p.wfhMaxPerMonth < 0 || p.wfhMaxPerMonth > 31) return 'Work from home days a month must be 0–31';
  if (!Number.isInteger(p.permissionMaxPerMonth) || p.permissionMaxPerMonth < 0 || p.permissionMaxPerMonth > 31) return 'Permissions a month must be 0–31';
  if (!Number.isInteger(p.permissionMaxMin) || p.permissionMaxMin < 15 || p.permissionMaxMin > 480) return 'The longest permission must be 15–480 minutes';
  if (!Number.isInteger(p.backDays) || p.backDays < 0 || p.backDays > 31) return 'Requests for past days: 0–31 days back';
  if (p.correctionMaxPerMonth !== undefined && (!Number.isInteger(p.correctionMaxPerMonth) || p.correctionMaxPerMonth < 0 || p.correctionMaxPerMonth > 31)) return 'Corrections a month must be 0–31';
  if (p.leaveTypes.length > 30) return 'At most 30 leave types';
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const t of p.leaveTypes) {
    const name = typeof t.name === 'string' ? t.name.trim() : '';
    if (!t.id || ids.has(t.id)) return 'Every leave type needs its own id';
    ids.add(t.id);
    if (!name) return 'Every leave type needs a name';
    if (name.length > 40) return 'Leave type names can be 40 characters at most';
    if (names.has(name.toLowerCase())) return 'Leave type names must be different';
    names.add(name.toLowerCase());
    if (typeof t.code !== 'string' || !t.code.trim() || t.code.trim().length > 8) return 'Every leave type needs a short code (up to 8 letters)';
    if (t.daysPerYear !== null && (typeof t.daysPerYear !== 'number' || t.daysPerYear < 0 || t.daysPerYear > 366 || (t.daysPerYear * 2) % 1 !== 0)) return 'Days a year must be 0–366 (half days allowed), or no limit';
  }
  if (p.leaveOn && !p.leaveTypes.some((t) => t.active)) return 'Switch on at least one leave type';
  return null;
}

/** "23 Dec", "23–24 Dec", "30 Dec – 2 Jan" for a request's days. */
export function requestDaysLabel(fromDay: string, toDay: string): string {
  const fmt = (d: string, withMonth: boolean) => {
    const [, m, day] = d.split('-').map(Number);
    return withMonth ? `${day} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]}` : String(day);
  };
  if (fromDay === toDay) return fmt(fromDay, true);
  if (fromDay.slice(0, 7) === toDay.slice(0, 7)) return `${fmt(fromDay, false)}–${fmt(toDay, true)}`;
  return `${fmt(fromDay, true)} – ${fmt(toDay, true)}`;
}

export const requestSpanDays = (fromDay: string, toDay: string) => daysBetween(fromDay, toDay) + 1;
