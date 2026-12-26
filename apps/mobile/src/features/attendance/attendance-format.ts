import type { AttendanceLiveState, AttendanceRowDto, AttendanceStatus, OutingKind } from '@veetracer/shared';

export const STATUS: Record<AttendanceStatus, { label: string; color: string }> = {
  PRESENT: { label: 'Present', color: '#059669' },
  LATE: { label: 'Late', color: '#d97706' },
  NOT_ARRIVED: { label: 'Not arrived', color: '#ea580c' },
  ABSENT: { label: 'Absent', color: '#e11d48' },
  DAY_OFF: { label: 'Day off', color: '#64748b' },
  UPCOMING: { label: 'Not started', color: '#64748b' },
};
export const HALF_DAY = { label: 'Half day', color: '#0284c7' };

/**
 * What the day really was, from the fields v1.40 added (older servers leave them out). A whole day of leave or a
 * holiday still comes as DAY_OFF; this says which. Null = show the status as it is.
 */
export function dayKind(r: AttendanceRowDto): { label: string; color: string } | null {
  if (r.leave && !r.leave.half) return { label: r.leave.code || r.leave.name, color: '#2563eb' };
  if (r.holiday && r.status === 'DAY_OFF') return { label: 'Holiday', color: '#db2777' };
  if (r.tour) return { label: 'On tour', color: '#0284c7' };
  return null;
}

/** Extra notes for a day: half leave, work from home, permission, on duty, holiday work, corrected by request, Check In buttons. */
export function dayNotes(r: AttendanceRowDto, t: (k: string, o?: Record<string, unknown>) => string): string[] {
  return [
    r.leave?.half && t('Half-day {{code}} ({{half}})', { code: r.leave.code || r.leave.name, half: r.leave.half === 'FIRST' ? t('first half') : t('second half') }),
    r.leave && !r.leave.paid && !r.leave.half && t('Unpaid'),
    r.wfh && t('Work from home'),
    r.holiday && r.status !== 'DAY_OFF' && t('Worked on holiday: {{name}}', { name: r.holiday }),
    r.holiday && r.status === 'DAY_OFF' && r.holiday,
    !!r.permissionMin && t('Permission {{n}} min', { n: r.permissionMin }),
    !!r.onDutyMin && t('On duty {{n}} min', { n: r.onDutyMin }),
    r.correctedByRequest && t('Corrected by request'),
    !!r.punches?.length && t('Check In button: {{n}}', { n: r.punches.length }),
    r.earlyStart && t('Early start {{time}} not counted', { time: hours(r.earlyStart.minutes) }),
    r.overtimeHeld && t('Overtime {{time}} waiting', { time: hours(r.overtimeHeld.minutes) }),
    r.noCheckOut && t('No check-out'),
    r.mockGps && t('Fake GPS'),
    !!r.offsiteWaiting && t('Off-site Check In waiting'),
    !!r.faceMismatch && t('Face did not match'),
  ].filter((x): x is string => typeof x === 'string' && !!x);
}
export const LIVE: Record<AttendanceLiveState, { label: string; color: string }> = {
  INSIDE: { label: 'Inside', color: '#059669' },
  OUT: { label: 'Out now', color: '#e11d48' },
  NO_SIGNAL: { label: 'No signal', color: '#d97706' },
};
export const KINDS: Record<OutingKind, string> = { UNEXPLAINED: 'Unexplained', OFFICIAL: 'Official duty', PERSONAL: 'Personal' };
/** An outing's kind inside a sentence ("Counted as: Personal work"). */
export const OUTING_WORDS: Record<OutingKind, string> = { UNEXPLAINED: 'Not explained yet', OFFICIAL: 'Official duty', PERSONAL: 'Personal work' };

const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
export const time = (iso: string | null | undefined) => (iso ? clock.format(Date.parse(iso)) : '—');
/** "8 h 40 min", "25 min", "9 h"; a dash for nothing. */
export const hours = (min: number) => {
  if (!min) return '—';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
};
export const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
/** YYYY-MM-DD plus or minus days, without time-zone surprises. */
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
