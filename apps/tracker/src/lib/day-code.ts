import type { PhoneMonthDay } from './api';

/**
 * The letter shown on a calendar day, like a paper muster roll:
 * P present · LT late · HD half day · PR permission · L leave · A absent · H holiday · WO week off · WFH work from home ·
 * OD on duty / on tour. Empty for days still to come (or today before arriving).
 */
export type DayCode = 'P' | 'LT' | 'HD' | 'PR' | 'L' | 'A' | 'H' | 'WO' | 'WFH' | 'OD' | '';

export const DAY_CODES: Exclude<DayCode, ''>[] = ['P', 'LT', 'HD', 'PR', 'L', 'A', 'H', 'WO', 'WFH', 'OD'];

export function dayCode(d: PhoneMonthDay | undefined): DayCode {
  if (!d) return '';
  if (d.holiday && d.status === 'DAY_OFF') return 'H';
  if (d.leave && !d.leaveHalf && d.status === 'DAY_OFF') return 'L';
  if (d.status === 'UPCOMING' || d.status === 'NOT_ARRIVED') return '';
  if (d.wfh) return 'WFH';
  if (d.halfDay) return 'HD';
  if (d.tour || (d.onDutyMin ?? 0) > 0) return 'OD';
  if ((d.permissionMin ?? 0) > 0 && (d.status === 'PRESENT' || d.status === 'LATE')) return 'PR';
  if (d.status === 'LATE') return 'LT';
  if (d.status === 'PRESENT') return 'P';
  if (d.status === 'ABSENT') return 'A';
  if (d.status === 'DAY_OFF') return 'WO';
  return '';
}

/** Colour family per letter (theme keys: soft background + strong text). */
export type CodeTone = 'success' | 'accent' | 'primary' | 'danger' | 'idle' | 'info';
export const CODE_TONE: Record<Exclude<DayCode, ''>, CodeTone> = {
  P: 'success',
  LT: 'accent',
  HD: 'primary',
  PR: 'info',
  L: 'primary',
  A: 'danger',
  H: 'accent',
  WO: 'idle',
  WFH: 'info',
  OD: 'info',
};

/** "6 h 40 min" / "45 min". */
export const hoursText = (min: number): string => {
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  return h ? `${h} h ${m % 60} min` : `${m} min`;
};

/** HH:mm in the phone's time zone (India for our customers). */
export const clock = (iso: string | null | undefined): string | null =>
  iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }) : null;

/** Minutes after midnight (phone time), for prefilling the correction form. */
export const minutesOf = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const d = new Date(iso);
  return d.getHours() * 60 + d.getMinutes();
};
