/**
 * Company holidays, notices to staff and the Tracker app's update prompt. Holidays turn a working day into a day off
 * (work on it is overtime); notices are plain text sent to the Tracker app as a phone notification and a Home card.
 */

export interface CompanyHolidayDto {
  id: string;
  /** YYYY-MM-DD (company time). */
  day: string;
  name: string;
  /** null = every branch. */
  branchId: string | null;
  branchName: string | null;
}

export type NoticeAudience = 'ALL' | 'BRANCHES' | 'PEOPLE';
export const NOTICE_AUDIENCES: NoticeAudience[] = ['ALL', 'BRANCHES', 'PEOPLE'];
export const NOTICE_TITLE_MAX = 80;
export const NOTICE_BODY_MAX = 1000;

export interface StaffNoticeDto {
  id: string;
  title: string;
  body: string;
  /** Pinned on top of the Tracker Home until it ends. */
  important: boolean;
  audience: NoticeAudience;
  branchIds: string[];
  objectIds: string[];
  /** Shown from / until (ISO); endsAt null = until deleted. */
  startsAt: string;
  endsAt: string | null;
  createdAt: string;
  createdBy: string | null;
  /** People it goes to and how many have opened it. */
  recipients: number;
  seen: number;
  /** Staff must tap "I have read this" (v1.46). */
  mustRead?: boolean;
  /** How many tapped "I have read this". */
  acked?: number;
}

/** Who has and hasn't seen a notice (web). */
export interface StaffNoticeSeenDto {
  seen: { objectId: string; name: string; seenAt: string; ackAt?: string | null }[];
  notSeen: { objectId: string; name: string }[];
}

/** GET /tracker/v1/notices: current notices for this phone's person, newest first. */
export interface PhoneNoticeDto {
  id: string;
  title: string;
  body: string;
  important: boolean;
  startsAt: string;
  endsAt: string | null;
  seen: boolean;
  /** v1.46: staff must tap "I have read this"; acked = they did. */
  mustRead?: boolean;
  acked?: boolean;
}

/** GET /tracker/v1/attendance/holidays: coming holidays for this phone's person. */
export interface PhoneHolidaysDto {
  holidays: { day: string; name: string }[];
}

/** In GET /tracker/v1/me: the oldest Tracker version the server still supports and the newest one out. */
export interface TrackerAppVersionInfo {
  /** Below this the app asks firmly to update (still works). */
  minVersion: string | null;
  /** Below this the app shows a gentle "update available" line. */
  latestVersion: string | null;
  /** Where to get it (Play Store or the download page). */
  url: string;
}

/** -1 / 0 / 1 for dotted version numbers ("1.9.0" < "1.10.0"). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** Validation for a holiday or a notice from the web form; null when fine. */
export function holidayError(h: { day: string; name: string }): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(h.day)) return 'Choose the date';
  const name = (h.name ?? '').trim();
  if (!name) return 'Give the holiday a name';
  if (name.length > 60) return 'Holiday names can be 60 characters at most';
  return null;
}

export function noticeError(n: { title: string; body: string; audience: NoticeAudience; branchIds: string[]; objectIds: string[]; startsAt: string; endsAt: string | null }): string | null {
  const title = (n.title ?? '').trim();
  if (!title) return 'Write a title';
  if (title.length > NOTICE_TITLE_MAX) return `The title can be ${NOTICE_TITLE_MAX} characters at most`;
  const body = (n.body ?? '').trim();
  if (!body) return 'Write the message';
  if (body.length > NOTICE_BODY_MAX) return `The message can be ${NOTICE_BODY_MAX} characters at most`;
  if (!NOTICE_AUDIENCES.includes(n.audience)) return 'Choose who gets it';
  if (n.audience === 'BRANCHES' && !n.branchIds.length) return 'Choose at least one branch';
  if (n.audience === 'PEOPLE' && !n.objectIds.length) return 'Choose at least one person';
  if (Number.isNaN(Date.parse(n.startsAt))) return 'Choose when it starts';
  if (n.endsAt !== null && (Number.isNaN(Date.parse(n.endsAt)) || Date.parse(n.endsAt) <= Date.parse(n.startsAt))) return 'The end must be after the start';
  return null;
}
