import { PrismaClient } from '@prisma/client';
import type { AttendanceRowDto, OutingKind } from '@veetracer/shared';
import { ObjInfo } from './report-queries';

export interface AttendanceDailyRow {
  objectId: string;
  name: string;
  employeeId: string | null;
  branch: string | null;
  day: string;
  shift: string;
  status: string;
  firstIn: string | null;
  lastOut: string | null;
  workedMin: number;
  onSiteMin: number;
  officialMin: number;
  personalMin: number;
  unexplainedMin: number;
  noSignalMin: number;
  lateMin: number;
  earlyMin: number;
  overtimeMin: number;
  site: string | null;
  inLocation: string | null;
  outLocation: string | null;
  selfie: string;
  selfieLocation: string | null;
  video: string;
  corrected: string;
  /** Approved leave that day ("Casual leave", "Casual leave (first half)"); empty when none. */
  leave: string;
  /** Paid leave (false for loss of pay); null when no leave. */
  leavePaid: boolean | null;
  workFromHome: boolean;
  /** Company holiday name; empty when none. */
  holiday: string;
  permissionMin: number;
  onDutyMin: number;
  onTour: boolean;
}

export interface AttendanceSummaryRow {
  objectId: string;
  name: string;
  employeeId: string | null;
  branch: string | null;
  workingDays: number;
  presentDays: number;
  lateDays: number;
  halfDays: number;
  absentDays: number;
  daysOff: number;
  attendancePct: number;
  workedMin: number;
  avgWorkedMin: number;
  officialMin: number;
  personalMin: number;
  unexplainedMin: number;
  noSignalMin: number;
  lateMin: number;
  earlyMin: number;
  overtimeMin: number;
  selfiesTaken: number;
  selfiesMissing: number;
  correctedDays: number;
}

/** One line per person for a pay period, in the units payroll software expects (days and decimal hours). */
export interface AttendancePayrollRow {
  objectId: string;
  employeeId: string | null;
  name: string;
  branch: string | null;
  from: string;
  to: string;
  /** Days the person was due to work (present, late, half day and absent). */
  workingDays: number;
  /** Full days attended (on time or late). */
  presentDays: number;
  halfDays: number;
  absentDays: number;
  /** Weekly offs / days off by the shift (or corrected to day off); leave and holidays are counted apart. */
  weeklyOffs: number;
  /** Company holidays not worked. */
  holidays: number;
  /** Approved paid leave (a half day counts 0.5). */
  paidLeaveDays: number;
  /** Approved unpaid leave (loss of pay type). */
  unpaidLeaveDays: number;
  /** Present + half of the half days + weekly offs + holidays + paid leave. */
  payableDays: number;
  /** Loss of pay: absent + half of the half days + unpaid leave. */
  lopDays: number;
  workFromHomeDays: number;
  tourDays: number;
  onDutyHours: number;
  permissionHours: number;
  lateDays: number;
  lateMinutes: number;
  earlyLeaveDays: number;
  earlyLeaveMinutes: number;
  workedHours: number;
  overtimeHours: number;
  officialDutyHours: number;
  unexplainedHours: number;
  correctedDays: number;
  /** Overtime and work before the shift waiting for the admin (not paid until approved). */
  overtimeWaitingHours: number;
  earlyWorkWaitingHours: number;
  /** Days that need a look before paying: no check-out, fake GPS, face mismatch, off-site Check In waiting. */
  noCheckOutDays: number;
  fakeGpsDays: number;
  faceMismatchDays: number;
  offsiteWaitingDays: number;
}

export interface AttendanceOutingRow {
  objectId: string;
  name: string;
  employeeId: string | null;
  branch: string | null;
  day: string;
  site: string | null;
  leftAt: string;
  returnedAt: string | null;
  minutes: number;
  kind: OutingKind;
  employeeSaid: string;
  employeeNote: string | null;
  decidedBy: string | null;
  note: string | null;
  location: string | null;
}

export interface AttendanceCorrectionRow {
  objectId: string;
  name: string;
  employeeId: string | null;
  branch: string | null;
  day: string;
  calculated: string;
  correctedTo: string;
  note: string | null;
  correctedBy: string | null;
  correctedAt: string | null;
}

type Report<R> = { rows: R[]; totals: Record<string, number>; totalRows: number };

const coords = (f: { lat: number; lng: number } | null | undefined) => (f ? `${f.lat.toFixed(6)}, ${f.lng.toFixed(6)}` : null);
/** A half day is a flag next to the status (see AttendanceRowDto.halfDay); a report shows it as the status. */
const statusOf = (r: Pick<AttendanceRowDto, 'status' | 'halfDay'>) => (r.halfDay ? 'HALF_DAY' : r.status);
const sum = <T>(rows: T[], f: (r: T) => number) => rows.reduce((n, r) => n + f(r), 0);
const byNameThenDay = (a: { name: string; day: string }, b: { name: string; day: string }) => a.name.localeCompare(b.name) || a.day.localeCompare(b.day);

const who = (objects: Map<string, ObjInfo>, id: string) => ({ employeeId: objects.get(id)?.plateNumber ?? null });

export function attendanceDailyReport(rows: AttendanceRowDto[], objects: Map<string, ObjInfo>, maxRows: number): Report<AttendanceDailyRow> {
  const all: AttendanceDailyRow[] = rows.map((r) => ({
    objectId: r.objectId,
    name: r.name,
    ...who(objects, r.objectId),
    branch: r.branch,
    day: r.day,
    shift: r.shift,
    status: statusOf(r),
    firstIn: r.firstIn,
    lastOut: r.lastOut,
    workedMin: r.workedMin,
    onSiteMin: r.onSiteMin,
    officialMin: r.officialMin,
    personalMin: r.personalMin,
    unexplainedMin: r.unexplainedMin,
    noSignalMin: r.noSignalMin,
    lateMin: r.lateMin,
    earlyMin: r.earlyMin,
    overtimeMin: r.overtimeMin,
    site: r.site,
    inLocation: coords(r.inFix),
    outLocation: coords(r.outFix),
    selfie: r.selfieAt ? 'Taken' : r.selfieMissing ? 'Missing' : '',
    selfieLocation: coords(r.selfieFix),
    video: r.videoAt ? 'Recorded' : r.videoMissing ? 'Missing' : '',
    corrected: r.corrected ? `Yes${r.correctionNote ? `: ${r.correctionNote}` : ''}` : r.correctedByRequest ? 'Yes: approved correction' : '',
    leave: r.leave ? `${r.leave.name}${r.leave.half ? (r.leave.half === 'FIRST' ? ' (first half)' : ' (second half)') : ''}` : '',
    leavePaid: r.leave ? r.leave.paid : null,
    workFromHome: !!r.wfh,
    holiday: r.holiday ?? '',
    permissionMin: r.permissionMin ?? 0,
    onDutyMin: r.onDutyMin ?? 0,
    onTour: !!r.tour,
  }));
  all.sort(byNameThenDay);
  const totals = {
    count: all.length,
    workedMin: sum(all, (r) => r.workedMin),
    onSiteMin: sum(all, (r) => r.onSiteMin),
    officialMin: sum(all, (r) => r.officialMin),
    personalMin: sum(all, (r) => r.personalMin),
    unexplainedMin: sum(all, (r) => r.unexplainedMin),
    noSignalMin: sum(all, (r) => r.noSignalMin),
    lateMin: sum(all, (r) => r.lateMin),
    earlyMin: sum(all, (r) => r.earlyMin),
    overtimeMin: sum(all, (r) => r.overtimeMin),
  };
  return { rows: all.slice(0, maxRows), totals, totalRows: all.length };
}

/**
 * One line per person for the period. Today's unfinished states (upcoming, not arrived) aren't counted yet.
 * Attendance % counts a half day as half, over the days the person was due: present, late, half day and absent.
 */
export function attendanceSummaryReport(rows: AttendanceRowDto[], objects: Map<string, ObjInfo>, maxRows: number): Report<AttendanceSummaryRow> {
  const people = new Map<string, AttendanceRowDto[]>();
  for (const r of rows) people.set(r.objectId, [...(people.get(r.objectId) ?? []), r]);
  const all: AttendanceSummaryRow[] = [...people.entries()].map(([objectId, days]) => {
    const whole = (s: string) => days.filter((d) => !d.halfDay && d.status === s).length;
    const presentDays = whole('PRESENT');
    const lateDays = whole('LATE');
    const halfDays = days.filter((d) => d.halfDay).length;
    const absentDays = whole('ABSENT');
    const workingDays = presentDays + lateDays + halfDays + absentDays;
    const workedMin = sum(days, (d) => d.workedMin);
    const attended = presentDays + lateDays + halfDays;
    return {
      objectId,
      name: days[0].name,
      ...who(objects, objectId),
      branch: days[0].branch,
      workingDays,
      presentDays,
      lateDays,
      halfDays,
      absentDays,
      daysOff: whole('DAY_OFF'),
      attendancePct: workingDays ? Math.round(((presentDays + lateDays + halfDays / 2) / workingDays) * 1000) / 10 : 0,
      workedMin,
      avgWorkedMin: attended ? Math.round(workedMin / attended) : 0,
      officialMin: sum(days, (d) => d.officialMin),
      personalMin: sum(days, (d) => d.personalMin),
      unexplainedMin: sum(days, (d) => d.unexplainedMin),
      noSignalMin: sum(days, (d) => d.noSignalMin),
      lateMin: sum(days, (d) => d.lateMin),
      earlyMin: sum(days, (d) => d.earlyMin),
      overtimeMin: sum(days, (d) => d.overtimeMin),
      selfiesTaken: days.filter((d) => d.selfieAt).length,
      selfiesMissing: days.filter((d) => d.selfieMissing).length,
      correctedDays: days.filter((d) => d.corrected).length,
      overtimeWaitingHours: decimalHours(sum(days, (d) => d.overtimeHeld?.minutes ?? 0)),
      earlyWorkWaitingHours: decimalHours(sum(days, (d) => d.earlyStart?.minutes ?? 0)),
      noCheckOutDays: days.filter((d) => d.noCheckOut).length,
      fakeGpsDays: days.filter((d) => d.mockGps).length,
      faceMismatchDays: days.filter((d) => (d.faceMismatch ?? 0) > 0).length,
      offsiteWaitingDays: days.filter((d) => (d.offsiteWaiting ?? 0) > 0).length,
    };
  });
  all.sort((a, b) => a.name.localeCompare(b.name));
  const totals = {
    count: all.length,
    workingDays: sum(all, (r) => r.workingDays),
    presentDays: sum(all, (r) => r.presentDays),
    lateDays: sum(all, (r) => r.lateDays),
    halfDays: sum(all, (r) => r.halfDays),
    absentDays: sum(all, (r) => r.absentDays),
    daysOff: sum(all, (r) => r.daysOff),
    workedMin: sum(all, (r) => r.workedMin),
    officialMin: sum(all, (r) => r.officialMin),
    personalMin: sum(all, (r) => r.personalMin),
    unexplainedMin: sum(all, (r) => r.unexplainedMin),
    noSignalMin: sum(all, (r) => r.noSignalMin),
    lateMin: sum(all, (r) => r.lateMin),
    earlyMin: sum(all, (r) => r.earlyMin),
    overtimeMin: sum(all, (r) => r.overtimeMin),
    selfiesTaken: sum(all, (r) => r.selfiesTaken),
    selfiesMissing: sum(all, (r) => r.selfiesMissing),
    correctedDays: sum(all, (r) => r.correctedDays),
  };
  return { rows: all.slice(0, maxRows), totals, totalRows: all.length };
}

const decimalHours = (min: number) => Math.round((min / 60) * 100) / 100;

/**
 * Payroll figures per person for the period. Payable days = present (on time or late) + half of the half days +
 * weekly offs; loss of pay = absent + half of the half days. Today's unfinished day (upcoming, not arrived) is left out.
 */
export function attendancePayrollReport(rows: AttendanceRowDto[], objects: Map<string, ObjInfo>, from: string, to: string, maxRows: number): Report<AttendancePayrollRow> {
  const people = new Map<string, AttendanceRowDto[]>();
  for (const r of rows) people.set(r.objectId, [...(people.get(r.objectId) ?? []), r]);
  const all: AttendancePayrollRow[] = [...people.entries()].map(([objectId, days]) => {
    // On a half day of leave the worked half counts 0.5 (the leave is the other half).
    const part = (d: AttendanceRowDto) => (d.leave?.half ? 0.5 : 1);
    const whole = (s: string) => days.filter((d) => !d.halfDay && d.status === s).reduce((n, d) => n + part(d), 0);
    const presentDays = whole('PRESENT') + whole('LATE');
    const halfDays = days.filter((d) => d.halfDay).reduce((n, d) => n + part(d), 0);
    const absentDays = whole('ABSENT');
    const off = days.filter((d) => !d.halfDay && d.status === 'DAY_OFF');
    const onLeave = (d: AttendanceRowDto) => !!d.leave && !d.leave.half;
    const holidays = off.filter((d) => !onLeave(d) && !!d.holiday).length;
    const weeklyOffs = off.filter((d) => !onLeave(d) && !d.holiday).length;
    const leaveDays = (paid: boolean) => days.filter((d) => d.leave && d.leave.paid === paid && (d.leave.half || d.status === 'DAY_OFF')).reduce((n, d) => n + (d.leave!.half ? 0.5 : 1), 0);
    const paidLeaveDays = leaveDays(true);
    const unpaidLeaveDays = leaveDays(false);
    return {
      objectId,
      ...who(objects, objectId),
      name: days[0].name,
      branch: days[0].branch,
      from,
      to,
      workingDays: presentDays + halfDays + absentDays,
      presentDays,
      halfDays,
      absentDays,
      weeklyOffs,
      holidays,
      paidLeaveDays,
      unpaidLeaveDays,
      payableDays: presentDays + halfDays / 2 + weeklyOffs + holidays + paidLeaveDays,
      lopDays: absentDays + halfDays / 2 + unpaidLeaveDays,
      workFromHomeDays: days.filter((d) => d.wfh).length,
      tourDays: days.filter((d) => d.tour).length,
      onDutyHours: decimalHours(sum(days, (d) => d.onDutyMin ?? 0)),
      permissionHours: decimalHours(sum(days, (d) => d.permissionMin ?? 0)),
      lateDays: days.filter((d) => d.lateMin > 0).length,
      lateMinutes: sum(days, (d) => d.lateMin),
      earlyLeaveDays: days.filter((d) => d.earlyMin > 0).length,
      earlyLeaveMinutes: sum(days, (d) => d.earlyMin),
      workedHours: decimalHours(sum(days, (d) => d.workedMin)),
      overtimeHours: decimalHours(sum(days, (d) => d.overtimeMin)),
      officialDutyHours: decimalHours(sum(days, (d) => d.officialMin)),
      unexplainedHours: decimalHours(sum(days, (d) => d.unexplainedMin)),
      correctedDays: days.filter((d) => d.corrected).length,
      overtimeWaitingHours: decimalHours(sum(days, (d) => d.overtimeHeld?.minutes ?? 0)),
      earlyWorkWaitingHours: decimalHours(sum(days, (d) => d.earlyStart?.minutes ?? 0)),
      noCheckOutDays: days.filter((d) => d.noCheckOut).length,
      fakeGpsDays: days.filter((d) => d.mockGps).length,
      faceMismatchDays: days.filter((d) => (d.faceMismatch ?? 0) > 0).length,
      offsiteWaitingDays: days.filter((d) => (d.offsiteWaiting ?? 0) > 0).length,
    };
  });
  all.sort((a, b) => a.name.localeCompare(b.name));
  const totals = {
    count: all.length,
    workingDays: sum(all, (r) => r.workingDays),
    presentDays: sum(all, (r) => r.presentDays),
    halfDays: sum(all, (r) => r.halfDays),
    absentDays: sum(all, (r) => r.absentDays),
    weeklyOffs: sum(all, (r) => r.weeklyOffs),
    holidays: sum(all, (r) => r.holidays),
    paidLeaveDays: sum(all, (r) => r.paidLeaveDays),
    unpaidLeaveDays: sum(all, (r) => r.unpaidLeaveDays),
    workFromHomeDays: sum(all, (r) => r.workFromHomeDays),
    tourDays: sum(all, (r) => r.tourDays),
    overtimeWaitingHours: sum(all, (r) => r.overtimeWaitingHours),
    earlyWorkWaitingHours: sum(all, (r) => r.earlyWorkWaitingHours),
    noCheckOutDays: sum(all, (r) => r.noCheckOutDays),
    fakeGpsDays: sum(all, (r) => r.fakeGpsDays),
    faceMismatchDays: sum(all, (r) => r.faceMismatchDays),
    offsiteWaitingDays: sum(all, (r) => r.offsiteWaitingDays),
    onDutyHours: decimalHours(sum(all, (r) => r.onDutyHours * 60)),
    permissionHours: decimalHours(sum(all, (r) => r.permissionHours * 60)),
    payableDays: sum(all, (r) => r.payableDays),
    lopDays: sum(all, (r) => r.lopDays),
    lateDays: sum(all, (r) => r.lateDays),
    lateMinutes: sum(all, (r) => r.lateMinutes),
    earlyLeaveDays: sum(all, (r) => r.earlyLeaveDays),
    earlyLeaveMinutes: sum(all, (r) => r.earlyLeaveMinutes),
    workedHours: decimalHours(sum(all, (r) => r.workedHours * 60)),
    overtimeHours: decimalHours(sum(all, (r) => r.overtimeHours * 60)),
    officialDutyHours: decimalHours(sum(all, (r) => r.officialDutyHours * 60)),
    unexplainedHours: decimalHours(sum(all, (r) => r.unexplainedHours * 60)),
    correctedDays: sum(all, (r) => r.correctedDays),
  };
  return { rows: all.slice(0, maxRows), totals, totalRows: all.length };
}

async function userNames(prisma: PrismaClient, ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  if (!wanted.length) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name]));
}

/** Every time outside during a shift: how long, what it counts as, what the employee said, who decided. */
export async function attendanceOutingsReport(prisma: PrismaClient, rows: AttendanceRowDto[], objects: Map<string, ObjInfo>, maxRows: number): Promise<Report<AttendanceOutingRow>> {
  const withOutings = rows.filter((r) => r.outings.length);
  const decisions = withOutings.length
    ? await prisma.attendanceOuting.findMany({
        where: { objectId: { in: [...new Set(withOutings.map((r) => r.objectId))] }, decidedById: { not: null } },
        select: { objectId: true, leftAt: true, decidedById: true },
      })
    : [];
  const names = await userNames(prisma, decisions.map((d) => d.decidedById));
  const decidedBy = new Map(decisions.map((d) => [`${d.objectId}:${d.leftAt.toISOString()}`, names.get(d.decidedById!) ?? null]));
  const all: AttendanceOutingRow[] = withOutings.flatMap((r) =>
    r.outings.map((o) => ({
      objectId: r.objectId,
      name: r.name,
      ...who(objects, r.objectId),
      branch: r.branch,
      day: r.day,
      site: o.site,
      leftAt: o.leftAt,
      returnedAt: o.returnedAt,
      minutes: o.minutes,
      kind: o.kind,
      employeeSaid: o.employeeKind ?? '',
      employeeNote: o.employeeNote ?? null,
      decidedBy: o.decidedByAdmin ? (decidedBy.get(`${r.objectId}:${new Date(o.leftAt).toISOString()}`) ?? '') : null,
      note: o.note,
      location: coords(o.fix),
    })),
  );
  all.sort((a, b) => byNameThenDay(a, b) || a.leftAt.localeCompare(b.leftAt));
  const of = (k: OutingKind) => sum(all.filter((r) => r.kind === k), (r) => r.minutes);
  const totals = { count: all.length, minutes: sum(all, (r) => r.minutes), officialMin: of('OFFICIAL'), personalMin: of('PERSONAL'), unexplainedMin: of('UNEXPLAINED') };
  return { rows: all.slice(0, maxRows), totals, totalRows: all.length };
}

/** Days changed by hand: what was calculated, what it became, who changed it and why. */
export async function attendanceCorrectionsReport(prisma: PrismaClient, companyId: string, objects: Map<string, ObjInfo>, from: string, to: string, maxRows: number): Promise<Report<AttendanceCorrectionRow>> {
  const days = await prisma.attendanceDay.findMany({
    where: { companyId, objectId: { in: [...objects.keys()] }, day: { gte: from, lte: to }, overrideStatus: { not: null } },
    select: { objectId: true, day: true, row: true, overrideStatus: true, overrideNote: true, overrideById: true, overrideAt: true },
  });
  const names = await userNames(prisma, days.map((d) => d.overrideById));
  const all: AttendanceCorrectionRow[] = days.map((d) => {
    const saved = d.row as unknown as Pick<AttendanceRowDto, 'status' | 'halfDay'> | null;
    return {
      objectId: d.objectId,
      name: objects.get(d.objectId)?.name ?? '',
      ...who(objects, d.objectId),
      branch: objects.get(d.objectId)?.branchName ?? null,
      day: d.day,
      calculated: saved ? statusOf(saved) : '',
      correctedTo: d.overrideStatus!,
      note: d.overrideNote,
      correctedBy: d.overrideById ? (names.get(d.overrideById) ?? null) : null,
      correctedAt: d.overrideAt?.toISOString() ?? null,
    };
  });
  all.sort(byNameThenDay);
  return { rows: all.slice(0, maxRows), totals: { count: all.length }, totalRows: all.length };
}
