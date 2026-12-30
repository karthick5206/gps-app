/**
 * Staff attendance: people tracked by phone / ID card check in and out automatically when they enter and leave a
 * work-site geofence. Shifts are set per company, branch or person (company time zone).
 */

import type { AttendanceRequestPolicy, LeaveHalf } from './attendance-requests';

export type AttendanceStatus = 'PRESENT' | 'LATE' | 'NOT_ARRIVED' | 'ABSENT' | 'DAY_OFF' | 'UPCOMING';

/** Time outside the work site during the shift: not yet explained, approved as official duty, or marked personal. */
export type OutingKind = 'UNEXPLAINED' | 'OFFICIAL' | 'PERSONAL';
/** What a person's phone says right now (today only). */
export type AttendanceLiveState = 'INSIDE' | 'OUT' | 'NO_SIGNAL';
/** A manual correction of a day. */
export type AttendanceOverride = 'PRESENT' | 'HALF_DAY' | 'ABSENT' | 'DAY_OFF';
export const ATTENDANCE_OVERRIDES: AttendanceOverride[] = ['PRESENT', 'HALF_DAY', 'ABSENT', 'DAY_OFF'];

export interface AttendanceShiftDto {
  id: string;
  name: string;
  days: number[];
  startMin: number;
  endMin: number;
  /** Branches on this shift. */
  branchIds: string[];
  /** People on this shift whatever their branch (wins over branchIds). */
  objectIds: string[];
  /** This shift's own break allowance / travel time; null or absent = the company setting. */
  breakMin?: number | null;
  travelMaxMin?: number | null;
}

export interface AttendanceSettingsDto {
  enabled: boolean;
  /** Work-site geofences. A person counts at those of their own branch and those without a branch. */
  geofenceIds: string[];
  /** Staff (tracked objects) covered; empty = every person (phone / ID card) in the company. */
  objectIds: string[];
  /** Default shift: working days, 0 = Sunday … 6 = Saturday. */
  days: number[];
  /** Default shift: working hours, minutes after midnight. */
  startMin: number;
  endMin: number;
  /** Arriving within this many minutes after the start is still on time. Only Super Admin can change it. */
  graceMin: number;
  /** Shifts for particular branches or people; everyone else is on the default shift. */
  shifts: AttendanceShiftDto[];
  /** Outside for less than this counts as inside and raises no alert. */
  shortExitMin: number;
  /** No data from the phone for this long is "no signal" (not counted as worked). */
  noSignalMin: number;
  /** Worked at least this long = half day; less = absent. */
  halfDayMin: number;
  /** Worked at least this long = full day. */
  fullDayMin: number;
  /** Alert again when someone is still out after this long; 0 = never. */
  outReminderMin: number;
  /** People who may attend at any branch's work site (used when otherBranchSites is off). */
  anyBranchObjectIds: string[];
  /** Every company work site counts for everyone, other branches too (default on). */
  otherBranchSites?: boolean;
  /** Going straight from one work site to a different one within this many minutes counts as official duty; 0 = off. */
  travelMaxMin?: number;
  /** Short trips out (back the same day, not answered) up to this many minutes in total a day are not questioned. */
  breakMin?: number;
  /** The company counts overtime at all (default on). Off: overtime is always 0. */
  overtimeOn?: boolean;
  /** Less than this past the shift end is not overtime (default OVERTIME_MIN_MIN). */
  overtimeMinMin?: number;
  /** Privacy hours: staff phones (Tracker 1.7+) send their location only during their shift ± workHoursMarginMin (default off). */
  trackWorkHoursOnly?: boolean;
  /** Minutes before the shift start and after its end that still count as work hours (default 60). */
  workHoursMarginMin?: number;
  /** Management's choice: staff are asked for a selfie when they check in. It never decides the status by itself. */
  selfieRequired: boolean;
  /** What the check-in asks for when selfieRequired is on: a photo, a 10-second video, or both from one recording. */
  checkInProof?: CheckInProof;
  /** Leave / work from home / permission requests from the Tracker app; absent = DEFAULT_REQUEST_POLICY. */
  requests?: AttendanceRequestPolicy;
  /** Check In / Check Out buttons in the Tracker app (inside a work site only); automatic check-in stays as backup. */
  checkInButtons?: boolean;
  /**
   * Work before the shift start: COUNT (as worked, the default and what companies had before), APPROVAL (not counted
   * until the admin approves it) or NONE (never counted unless the admin approves it anyway). Approval = an approved
   * on duty (or correction) covering the time.
   */
  earlyWork?: EarlyWorkRule;
  /** Minutes before the shift start that always count, without approval (default 15). */
  earlyGraceMin?: number;
  /** How attendance is taken (default AUTO); branches and people can have their own (modeOverrides). */
  attendanceMode?: AttendanceMode;
  modeOverrides?: AttendanceModeOverride[];
  /** Check In works from this many minutes before the shift start; null / absent = any time. */
  checkInOpensMin?: number | null;
  /** Overtime counts only when the admin approves it (an approved on duty covering the time). Default off. */
  overtimeApproval?: boolean;
  /** Prove it is the employee before Check In / Out (default NONE). FACE / BOTH: face match against the approved face. */
  identityCheck?: IdentityCheck;
  /** Face doesn't match at Check In: FLAG (accept, mark the day) or BLOCK (refuse). Default FLAG. */
  faceAction?: FaceAction;
  /**
   * What proves the employee is at the work site for Check In / Out (Office mode and the buttons): GPS inside a work
   * site, the office Wi-Fi, or the rotating QR code shown at the office. Any one ticked way is enough. Default ['GPS'].
   */
  placeProof?: PlaceProof[];
  /** Office Wi-Fi names (SSID) that count as being at the work site; branchId null = any branch. */
  officeWifi?: OfficeWifi[];
  /** Check In away from the work site: BLOCK, or APPROVAL (sent to the admin, counted once approved). Default APPROVAL. */
  offsiteCheckIn?: OffsiteCheckIn;
}

/** Master switch for face match. While false: FACE → NONE, BOTH → FINGERPRINT, and the web hides it. */
export const FACE_MATCH_ON = true;
/** The identity check that is really applied, with face match parked. */
export function effectiveIdentityCheck(v: IdentityCheck | null | undefined): IdentityCheck {
  const c = v ?? 'NONE';
  if (FACE_MATCH_ON) return c;
  return c === 'FACE' ? 'NONE' : c === 'BOTH' ? 'FINGERPRINT' : c;
}

export const FACE_ACTIONS = ['FLAG', 'BLOCK'] as const;
export type FaceAction = (typeof FACE_ACTIONS)[number];
export const PLACE_PROOFS = ['GPS', 'WIFI', 'QR'] as const;
export type PlaceProof = (typeof PLACE_PROOFS)[number];
export const OFFSITE_CHECK_INS = ['BLOCK', 'APPROVAL'] as const;
export type OffsiteCheckIn = (typeof OFFSITE_CHECK_INS)[number];
export interface OfficeWifi {
  name: string;
  branchId?: string | null;
}
/** Wi-Fi names as phones report them: without quotes, trimmed, case ignored. */
export function wifiNameKey(name: string | null | undefined): string {
  return (name ?? '').trim().replace(/^"(.*)"$/, '$1').trim().toLowerCase();
}
/** How a Check In / Out was accepted. */
export type PunchVia = 'GPS' | 'WIFI' | 'QR' | 'OFFSITE' | 'FIELD' | 'WFH' | 'TOUR';
export type OffsiteStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type FaceStatus = 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';

export const IDENTITY_CHECKS = ['NONE', 'FINGERPRINT', 'FACE', 'BOTH'] as const;
export type IdentityCheck = (typeof IDENTITY_CHECKS)[number];

/**
 * OFFICE: Check In / Check Out at the work site, no tracking. AUTO: automatic by the work site, tracking in working
 * hours (today's behaviour). AUTO_PRIVATE: automatic, tracking only around the shift and none after leaving for the
 * day. FIELD: Check In / Check Out anywhere, tracking only while checked in.
 */
export type AttendanceMode = 'OFFICE' | 'AUTO' | 'AUTO_PRIVATE' | 'FIELD';
export const ATTENDANCE_MODES: AttendanceMode[] = ['OFFICE', 'AUTO', 'AUTO_PRIVATE', 'FIELD'];
export const ATTENDANCE_MODE_LABELS: Record<AttendanceMode, string> = { OFFICE: 'Office: Check In / Check Out', AUTO: 'Automatic', AUTO_PRIVATE: 'Automatic, track only at work', FIELD: 'Field force: track on duty' };
/** A mode for some branches and people; a person's own entry wins over their branch's. */
export interface AttendanceModeOverride {
  mode: AttendanceMode;
  branchIds: string[];
  objectIds: string[];
}
/** The modes that use the Check In / Check Out buttons (they also decide attendance, not the work site visits). */
export const PUNCH_MODES: AttendanceMode[] = ['OFFICE', 'FIELD'];
/** A Check In without a Check Out ends on its own this long after the shift end (flagged "No check-out"). */
export const AUTO_CHECKOUT_MIN = 60;

/** A person's attendance mode: their own override, else their branch's, else the company's. */
export function modeOf(s: Pick<AttendanceSettingsDto, 'attendanceMode' | 'modeOverrides'>, objectId: string, branchId: string | null): AttendanceMode {
  const o = s.modeOverrides ?? [];
  return o.find((x) => x.objectIds.includes(objectId))?.mode ?? (branchId ? o.find((x) => x.branchIds.includes(branchId))?.mode : undefined) ?? s.attendanceMode ?? 'AUTO';
}

/** A work window the phone is never inside (one minute at midnight): no tracking. */
export const NO_TRACKING_WINDOW: WorkWindow = { days: [0, 1, 2, 3, 4, 5, 6], startMin: 0, endMin: 1 };

export type EarlyWorkRule = 'COUNT' | 'APPROVAL' | 'NONE';
export const EARLY_WORK_RULES: EarlyWorkRule[] = ['COUNT', 'APPROVAL', 'NONE'];
export const EARLY_GRACE_MIN = 15;

/** Approved leave on a row: the type's name, and the half when it is a half day. */
export interface AttendanceRowLeave {
  typeId: string;
  name: string;
  code: string;
  paid: boolean;
  half: LeaveHalf | null;
}

export const DEFAULT_ATTENDANCE: AttendanceSettingsDto = {
  enabled: false,
  geofenceIds: [],
  objectIds: [],
  days: [1, 2, 3, 4, 5, 6],
  startMin: 9 * 60 + 30,
  endMin: 18 * 60 + 30,
  graceMin: 15,
  shifts: [],
  shortExitMin: 5,
  noSignalMin: 20,
  halfDayMin: 4 * 60,
  fullDayMin: 8 * 60,
  outReminderMin: 60,
  anyBranchObjectIds: [],
  otherBranchSites: true,
  travelMaxMin: 120,
  breakMin: 45,
  overtimeOn: true,
  overtimeMinMin: 15,
  selfieRequired: false,
  checkInProof: 'PHOTO',
};

export type CheckInProof = 'PHOTO' | 'VIDEO' | 'PHOTO_AND_VIDEO';
export const CHECK_IN_PROOFS: CheckInProof[] = ['PHOTO', 'VIDEO', 'PHOTO_AND_VIDEO'];
/** Longest check-in video the phone records. */
export const CHECK_IN_VIDEO_SEC = 10;

/** Check-in selfies are personal data: they are kept this long, then deleted. */
export const ATTENDANCE_SELFIE_KEEP_DAYS = 90;

/** Where a phone was when it crossed the fence. */
export interface AttendanceFix {
  lat: number;
  lng: number;
  /** GPS accuracy radius in metres, when the phone reported it. */
  accuracyM: number | null;
}

export interface AttendanceOutingDto {
  /** ISO time; with the object it identifies the outing. */
  leftAt: string;
  /** null = not back yet. */
  returnedAt: string | null;
  minutes: number;
  kind: OutingKind;
  note: string | null;
  site: string | null;
  fix: AttendanceFix | null;
  /** What the employee answered in the Tracker app. */
  employeeKind?: OutingKind | null;
  employeeNote?: string | null;
  /** An admin decided: it no longer follows the employee's answer. */
  decidedByAdmin?: boolean;
  /** Decided by the rules, not asked: TRAVEL = straight from one work site to another, PERMISSION = approved permission. */
  /** TRAVEL between sites, PERMISSION within an approved permission, CHECKED_OUT = ended by a Check Out tap (Office / Field force). */
  auto?: 'TRAVEL' | 'PERMISSION' | 'CHECKED_OUT' | null;
}

export interface AttendanceRowDto {
  objectId: string;
  name: string;
  day: string;
  status: AttendanceStatus;
  /** Worked less than a full day. Separate from status: installed apps can't show a status they don't know. */
  halfDay: boolean;
  firstIn: string | null;
  lastOut: string | null;
  /** Time inside the work sites that day (minutes), short exits included and no-signal time left out. */
  onSiteMin: number;
  /** Inside + official duty. */
  workedMin: number;
  officialMin: number;
  personalMin: number;
  unexplainedMin: number;
  noSignalMin: number;
  site: string | null;
  /** Minutes after start + grace (late arrivals). */
  lateMin: number;
  /** Minutes before the shift end at the final exit. */
  earlyMin: number;
  /** Worked beyond the length of the shift. */
  overtimeMin: number;
  branch: string | null;
  shift: string;
  state: AttendanceLiveState | null;
  /** Already inside when the attendance window opened: the phone may have stayed at the site overnight. */
  carriedOver: boolean;
  inFix: AttendanceFix | null;
  outFix: AttendanceFix | null;
  outings: AttendanceOutingDto[];
  /** Corrected by hand. */
  corrected: boolean;
  correctionNote: string | null;
  /** When the check-in selfie was taken. */
  selfieAt?: string | null;
  /** Where the phone was then (selfies from before 2026-11-06 have none). */
  selfieFix?: AttendanceFix | null;
  /** When the check-in video was recorded. */
  videoAt?: string | null;
  /** A video was asked for and there is none. */
  videoMissing?: boolean;
  /** A selfie was asked for and there is none. */
  selfieMissing?: boolean;
  /** Approved leave that day (whole or half). A whole day of leave shows status DAY_OFF (older apps know it). */
  leave?: AttendanceRowLeave | null;
  /** Approved work from home: counted from the check-in selfie and the phone's tracking, not the work site. */
  wfh?: boolean;
  /** Approved permission minutes that day. */
  permissionMin?: number;
  /** Company holiday that day (its name). With nobody at work the row is DAY_OFF; work on it is overtime. */
  holiday?: string | null;
  /** Approved on duty minutes (counted as worked) and on tour (the whole shift counted). */
  onDutyMin?: number;
  tour?: boolean;
  /** In / out times fixed by an approved attendance correction. */
  correctedByRequest?: boolean;
  /** Check In / Check Out button presses that day (v1.42: how each was accepted, the face match result). */
  punches?: { id?: string; kind: 'IN' | 'OUT'; at: string; via?: PunchVia | null; site?: string | null; offsite?: OffsiteStatus | null; note?: string | null; faceOk?: boolean | null; faceScore?: number | null; hasPhoto?: boolean }[];
  /** Check In away from the work site waiting for the admin (not counted until approved). */
  offsiteWaiting?: number;
  /** Check In / Out where the face didn't match the approved face. */
  faceMismatch?: number;
  /** Time worked before the shift that is not counted (company rule APPROVAL / NONE) until the admin approves it. */
  earlyStart?: { from: string; to: string; minutes: number } | null;
  /** Overtime waiting for approval (company rule overtimeApproval). */
  overtimeHeld?: { from: string; to: string; minutes: number } | null;
  /** The person's attendance mode that day. */
  mode?: AttendanceMode;
  /** Checked in and never checked out: ended automatically at the shift end. */
  noCheckOut?: boolean;
  /** The phone used a fake-location app that day. */
  mockGps?: boolean;
}

export interface AttendanceDayDto {
  day: string;
  enabled: boolean;
  workingDay: boolean;
  rows: AttendanceRowDto[];
  /** Half-day rows are counted in halfDays, not under their status. */
  counts: Record<AttendanceStatus, number>;
  halfDays: number;
  /** Rows on a whole day of leave (counted here, not under DAY_OFF). */
  onLeave?: number;
  /** Rows working from home (also counted under their status). */
  wfh?: number;
  /** Company holiday today (its name). */
  holiday?: string | null;
}

/**
 * v1.43 Today card, worded on the server so a text change needs no app release. Every text comes in English with
 * Hindi / Tamil when known (the app picks its language, English as fallback). The app only draws it: status strip
 * (tone + icon + title + subtitle), big number, tag, bar, the last events of the day. Buttons and questions stay in
 * the app (they act), the card only describes.
 */
export type CardText = { en: string; hi?: string; ta?: string };
export type TodayCardTone = 'GO' | 'AWAY' | 'WAIT' | 'OFF' | 'HOME' | 'FIELD' | 'LEAVE' | 'HOLIDAY';
/** Icons the app knows (an unknown one draws as a dot): add new ones only with an app release. */
export type TodayCardIcon = 'check' | 'walk' | 'clock' | 'moon' | 'home' | 'car' | 'pin' | 'login' | 'logout' | 'camera' | 'video' | 'face' | 'calendar' | 'sun' | 'alert' | 'coffee' | 'signal';
export interface TodayCardDto {
  tone: TodayCardTone;
  icon: TodayCardIcon;
  title: CardText;
  subtitle?: CardText | null;
  /** The big number ("5 h 45 min") and what it is ("worked today"). */
  big: CardText;
  bigLabel: CardText;
  /** Small tag on the right ("3 h 15 min left", "Full day"), in the tone given. */
  tag?: CardText | null;
  tagTone?: TodayCardTone;
  /** Bar across the shift: parts in order, pct of the whole bar. */
  bar?: { kind: 'WORKED' | 'AWAY' | 'WAITING'; pct: number }[];
  /** Last events of the day, oldest first; moreEvents = how many earlier ones are left out. */
  events: { icon: TodayCardIcon; tone?: 'GO' | 'AWAY' | 'WAIT'; title: CardText; sub?: CardText | null; at: string; time: string }[];
  moreEvents?: number;
}

/** What the Tracker app shows its employee (GET /tracker/v1/attendance). */
export interface PhoneAttendanceDto {
  /** v1.43: the Today card, worded by the server (older servers: none, the app words it). */
  card?: TodayCardDto | null;
  /** Attendance covers this phone today. Everything else is empty when it doesn't. */
  enabled: boolean;
  firstIn: string | null;
  state: AttendanceLiveState | null;
  site: string | null;
  /** Today's time outside still waiting for an answer, latest first. */
  outings: { leftAt: string; returnedAt: string | null; minutes: number; site: string | null }[];
  /** Ask for the check-in selfie now. */
  selfieNeeded: boolean;
  selfieAt: string | null;
  /** What to record (older servers: a photo). */
  proof?: CheckInProof;
  /** Ask for the check-in video now. */
  videoNeeded?: boolean;
  videoAt?: string | null;
  /** Today's shift, minutes after midnight (company time). */
  shiftStartMin?: number;
  shiftEndMin?: number;
  /** Left the site for the day (after the last visit, once it is over); null while inside or before check-in. */
  lastOut?: string | null;
  /** Minutes counted as worked so far today (on site + official time outside). */
  workedMin?: number;
  /** Approved work from home today: the selfie is taken where the employee is, not at a work site. */
  wfh?: boolean;
  /** v1.42: ask for the phone's fingerprint / screen lock (FINGERPRINT, BOTH) before Check In / Out. */
  identityCheck?: IdentityCheck;
  /** Approved leave today (name of the type), with the half for a half day. */
  leave?: string | null;
  leaveHalf?: LeaveHalf | null;
  /** Company holiday today (its name). */
  holiday?: string | null;
  /** On tour today (approved). */
  tour?: boolean;
  /** Check In / Check Out buttons are on for this company; punchedIn = the last press today was Check In. */
  checkInButtons?: boolean;
  punchedIn?: boolean;
  /** The last button press today. */
  lastPunchAt?: string | null;
  /** v1.42: the person's attendance mode, and when Check In opens today (null = any time). */
  mode?: AttendanceMode;
  checkInOpensAt?: string | null;
  /** v1.42: what proves the work site for Check In, and whether Check In elsewhere can be sent for approval. */
  placeProof?: PlaceProof[];
  offsiteCheckIn?: OffsiteCheckIn;
  /** An off-site Check In today still waits for the admin. */
  offsiteWaiting?: boolean;
  /** Time before the shift / overtime not counted until approved: the app asks why (an on duty request). */
  earlyStart?: { from: string; to: string; minutes: number } | null;
  overtimeHeld?: { from: string; to: string; minutes: number } | null;
  /** Face registration of this person (FACE / BOTH). */
  faceStatus?: FaceStatus;
}

/** GET /tracker/v1/attendance/month: the employee's own month for the Tracker app calendar (days up to today). */
export interface PhoneAttendanceMonthDto {
  enabled: boolean;
  /** YYYY-MM (company time zone). */
  month: string;
  days: {
    day: string;
    status: AttendanceStatus;
    halfDay: boolean;
    workedMin: number;
    lateMin: number;
    leave?: string | null;
    leaveHalf?: LeaveHalf | null;
    wfh?: boolean;
    holiday?: string | null;
    tour?: boolean;
    /** Tap-a-day details (from v1.45.0; older servers leave them out). First in / last out as ISO instants. */
    firstIn?: string | null;
    lastOut?: string | null;
    site?: string | null;
    shift?: string | null;
    earlyMin?: number;
    permissionMin?: number;
    onDutyMin?: number;
    /** Time away from the place during the day: for work / own / not explained. */
    officialMin?: number;
    personalMin?: number;
    unexplainedMin?: number;
    /** Changed by an approved correction (or by an admin). */
    corrected?: boolean;
    /** A correction request for this day is waiting for the manager. */
    correctionWaiting?: boolean;
  }[];
  /** Half days are counted only in halfDay; whole days of leave only in leave. */
  totals: { present: number; late: number; halfDay: number; absent: number; leave?: number; wfh?: number; holiday?: number };
}

/** A notification the phone should show (in the answer to a position upload). The id says when it is a new one. */
export interface PhoneAttention {
  id: string;
  title: string;
  text: string;
}

/** Which notification, if any, today's state calls for. */
/** For the evening summary: the time now (minutes after local midnight) and how to show an instant as HH:mm locally. */
export interface PhoneSummaryClock {
  nowMin: number;
  hhmm: (iso: string) => string;
}

const hm = (min: number) => {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? `${h} h ${m} m` : `${m} m`;
};

export function phoneAttention(a: PhoneAttendanceDto, day: string, clock?: PhoneSummaryClock): PhoneAttention | null {
  if (!a.enabled) return null;
  if (a.selfieNeeded || a.videoNeeded) return { id: `selfie:${day}`, title: a.proof && a.proof !== 'PHOTO' ? 'Record your check-in video' : 'Take your check-in selfie', text: 'Open VeeTrax Tracker to take it.' };
  const out = a.outings[0];
  if (out) return { id: `outing:${out.leftAt}`, title: `You left ${out.site ?? 'the work site'}`, text: 'Tap to say if it is official duty or personal.' };
  // Check In / Check Out modes: remind once at the shift end when still checked in.
  if (clock && a.punchedIn && a.mode && PUNCH_MODES.includes(a.mode) && a.shiftEndMin !== undefined && a.shiftStartMin !== undefined && a.shiftEndMin > a.shiftStartMin && clock.nowMin >= a.shiftEndMin) {
    return { id: `checkout:${day}`, title: 'Your shift has ended', text: 'Tap Check Out in VeeTrax Tracker when you leave.' };
  }
  // Evening summary, once a day: left for the day after the shift end (day shifts only; a lunch exit is not the end).
  const dayShift = a.shiftStartMin !== undefined && a.shiftEndMin !== undefined && a.shiftEndMin > a.shiftStartMin;
  if (clock && dayShift && a.firstIn && a.lastOut && a.state !== 'INSIDE' && clock.nowMin >= a.shiftEndMin! && (a.workedMin ?? 0) > 0) {
    return { id: `summary:${day}`, title: `Today: ${hm(a.workedMin!)} worked`, text: `In ${clock.hhmm(a.firstIn)} · out ${clock.hhmm(a.lastOut)}. Have a good evening.` };
  }
  return null;
}

export interface Visit {
  enter: number;
  /** null = still inside. */
  exit: number | null;
  site: string;
  enterFix?: AttendanceFix | null;
  exitFix?: AttendanceFix | null;
  /** The exit was a Check Out tap: the person ended work on purpose, so nobody is asked why they left. */
  checkedOut?: boolean;
}

export interface TimeSpan {
  from: number;
  to: number;
}

/** One person's day: local midnight bounds, shift instants and the limits in force. */
export interface AttendanceWindow {
  workingDay: boolean;
  dayStart: number;
  dayEnd: number;
  start: number;
  grace: number;
  end: number;
  shortExitMin: number;
  halfDayMin: number;
  fullDayMin: number;
  /** See AttendanceSettingsDto.travelMaxMin / breakMin; absent = off. */
  travelMaxMin?: number;
  breakMin?: number;
  /** See AttendanceSettingsDto.overtimeMinMin; absent = OVERTIME_MIN_MIN. */
  overtimeMinMin?: number;
  /** false = the company doesn't count overtime. */
  overtimeOn?: boolean;
  /** Approved permissions in the middle of the shift: time out within them is personal, not asked and not alerted. */
  excused?: TimeSpan[];
  /** A company holiday (workingDay is false): time worked counts as overtime. */
  holiday?: boolean;
  /** See AttendanceSettingsDto.earlyWork; absent = COUNT. */
  earlyWork?: EarlyWorkRule;
  /** Time before the shift start that counts without approval: from this instant on (absent = the shift start). */
  earlyFrom?: number;
  /** Approved on duty / corrections: time before the shift (and overtime, with overtimeApproval) within them counts. */
  earlyApproved?: TimeSpan[];
  /** Overtime only within approved spans (earlyApproved). */
  overtimeApproval?: boolean;
}

/** Fence time counts from this long before the shift until this long after it. */
export const ATTENDANCE_BEFORE_SHIFT_MIN = 3 * 60;
export const ATTENDANCE_AFTER_SHIFT_MIN = 6 * 60;
/** Less than this past the shift end is not overtime (packing up, a few minutes late leaving). */
export const OVERTIME_MIN_MIN = 15;

const MIN = 60_000;
const PERMISSION_SLACK_MS = 15 * MIN;
const toMin = (ms: number) => Math.round(ms / MIN);
const total = (spans: TimeSpan[]) => spans.reduce((sum, x) => sum + (x.to - x.from), 0);

function overlap(a: TimeSpan[], b: TimeSpan[]): number {
  let ms = 0;
  for (const x of a) for (const y of b) ms += Math.max(0, Math.min(x.to, y.to) - Math.max(x.from, y.from));
  return ms;
}

/** The parts of `spans` outside every span of `cut`. */
function minus(spans: TimeSpan[], cut: TimeSpan[]): TimeSpan[] {
  let out = spans.map((x) => ({ ...x }));
  for (const c of cut) {
    const next: TimeSpan[] = [];
    for (const x of out) {
      if (c.to <= x.from || c.from >= x.to) next.push(x);
      else {
        if (c.from > x.from) next.push({ from: x.from, to: c.from });
        if (c.to < x.to) next.push({ from: c.to, to: x.to });
      }
    }
    out = next;
  }
  return out;
}

/** The parts of `spans` inside `within`. */
function within(spans: TimeSpan[], area: TimeSpan[]): TimeSpan[] {
  const out: TimeSpan[] = [];
  for (const x of spans) for (const y of area) {
    const from = Math.max(x.from, y.from);
    const to = Math.min(x.to, y.to);
    if (to > from) out.push({ from, to });
  }
  return out.sort((p, q) => p.from - q.from);
}

function merged(spans: TimeSpan[]): TimeSpan[] {
  const out: TimeSpan[] = [];
  for (const x of [...spans].sort((p, q) => p.from - q.from)) {
    const last = out[out.length - 1];
    if (last && x.from <= last.to) last.to = Math.max(last.to, x.to);
    else out.push({ ...x });
  }
  return out;
}

export interface OutingDecision {
  kind: OutingKind;
  note: string | null;
  employeeKind?: OutingKind | null;
  employeeNote?: string | null;
  decidedByAdmin?: boolean;
}

export interface AttendanceDayResult {
  status: AttendanceStatus;
  halfDay: boolean;
  firstIn: number | null;
  lastOut: number | null;
  onSiteMin: number;
  workedMin: number;
  officialMin: number;
  personalMin: number;
  unexplainedMin: number;
  noSignalMin: number;
  site: string | null;
  lateMin: number;
  earlyMin: number;
  overtimeMin: number;
  state: AttendanceLiveState | null;
  carriedOver: boolean;
  inFix: AttendanceFix | null;
  outFix: AttendanceFix | null;
  /** Time before the shift not counted (company rule) until approved. */
  earlyStart: { from: number; to: number; minutes: number } | null;
  /** Overtime not counted until approved (overtimeApproval). */
  overtimeHeld: { from: number; to: number; minutes: number } | null;
  outings: ({ leftAt: number; returnedAt: number | null; minutes: number; kind: OutingKind; note: string | null; site: string | null; fix: AttendanceFix | null } & Pick<OutingDecision, 'employeeKind' | 'employeeNote' | 'decidedByAdmin'> & { auto?: 'TRAVEL' | 'PERMISSION' | 'CHECKED_OUT' | null })[];
}

/**
 * One person's day from their fence visits, the periods without phone data and the admin's outing decisions.
 *
 * Time between first in and last out is split into inside (short exits included), official duty, personal, unexplained
 * and no signal. No signal takes precedence over inside, personal and unexplained: nobody knows where the phone was.
 * Approved official duty stays official. Worked = inside + official.
 */
export function attendanceOf(
  visits: Visit[],
  w: AttendanceWindow,
  now: number,
  gaps: TimeSpan[] = [],
  decisions: ReadonlyMap<number, OutingDecision> = new Map(),
): AttendanceDayResult {
  const windowStart = Math.max(w.dayStart, w.start - ATTENDANCE_BEFORE_SHIFT_MIN * MIN);
  const windowEnd = Math.min(w.dayEnd, w.end + ATTENDANCE_AFTER_SHIFT_MIN * MIN);
  const until = Math.min(now, windowEnd);
  const inDay = visits
    .map((v) => ({ ...v, from: Math.max(v.enter, windowStart), to: Math.min(v.exit ?? until, windowEnd) }))
    .filter((v) => v.to > v.from)
    .sort((a, b) => a.from - b.from);

  // Visits that overlap or touch (neighbouring sites) are one stay.
  const stays: (typeof inDay)[number][] = [];
  for (const v of inDay) {
    const prev = stays[stays.length - 1];
    if (prev && v.from <= prev.to) {
      if (v.to > prev.to || v.exit === null) stays[stays.length - 1] = { ...prev, to: Math.max(prev.to, v.to), exit: v.exit, exitFix: v.exitFix, checkedOut: v.checkedOut };
    } else stays.push(v);
  }

  const first = stays[0];
  const last = stays[stays.length - 1];
  const open = !!last && last.exit === null;
  const firstIn = first?.from ?? null;
  // Still inside when the window closed (past midnight, say): that is no exit.
  const lastOut = last && !open && (last.exit as number) <= windowEnd ? last.to : null;
  const carriedOver = !!first && first.enter < windowStart;

  // Outings: only the part inside the shift counts; a final exit before the shift end stays open until the end.
  const outings: AttendanceDayResult['outings'] = [];
  const counted: { span: TimeSpan; kind: OutingKind }[] = [];
  const insideSpans: TimeSpan[] = stays.map((v) => ({ from: v.from, to: v.to }));
  let breakLeftMs = (w.breakMin ?? 0) * MIN;
  const addOuting = (stay: (typeof inDay)[number], returnedAt: number | null, nextSite: string | null) => {
    const leftAt = stay.to;
    const outUntil = returnedAt ?? Math.min(now, w.end);
    if (outUntil - leftAt < w.shortExitMin * MIN) {
      if (returnedAt !== null) insideSpans.push({ from: leftAt, to: returnedAt }); // short exit: counts as inside
      return;
    }
    const span = { from: Math.max(leftAt, w.start), to: Math.min(outUntil, w.end) };
    if (span.to <= span.from) return; // entirely outside the shift
    const decision = decisions.get(leftAt);
    // Straight from one work site to a different one, in reasonable time: travel on duty, nobody is asked.
    const travel = !decision && returnedAt !== null && !!nextSite && !!stay.site && nextSite !== stay.site && returnedAt - leftAt <= (w.travelMaxMin ?? 0) * MIN;
    // Back again, not answered, and within what is left of the day's break allowance: counts as inside, not questioned.
    if (!decision && !travel && returnedAt !== null && span.to - span.from <= breakLeftMs) {
      breakLeftMs -= span.to - span.from;
      insideSpans.push({ from: leftAt, to: returnedAt });
      return;
    }
    // Within an approved permission (15 minutes either side): personal time the employee was allowed; nobody is asked.
    // Ended with a Check Out tap: their own time off (a break, or going home early), never questioned as an outing.
    const checkedOut = !decision && !travel && !!stay.checkedOut;
    const permitted = !decision && !travel && !checkedOut && (w.excused ?? []).some((x) => span.from >= x.from - PERMISSION_SLACK_MS && span.to <= x.to + PERMISSION_SLACK_MS);
    const kind = travel ? 'OFFICIAL' : permitted || checkedOut ? 'PERSONAL' : (decision?.kind ?? 'UNEXPLAINED');
    counted.push({ span, kind });
    outings.push({ leftAt, returnedAt, minutes: toMin(span.to - span.from), kind, note: permitted ? 'Permission' : checkedOut ? 'Checked out' : (decision?.note ?? null), site: stay.site || null, fix: stay.exitFix ?? null, employeeKind: decision?.employeeKind ?? null, employeeNote: decision?.employeeNote ?? null, decidedByAdmin: decision?.decidedByAdmin ?? false, auto: travel ? 'TRAVEL' : permitted ? 'PERMISSION' : checkedOut ? 'CHECKED_OUT' : null });
  };
  stays.forEach((v, i) => {
    const next = stays[i + 1];
    if (next) addOuting(v, next.from, next.site || null);
    else if (!open) addOuting(v, null, null);
  });

  let inside = merged(insideSpans);
  // Work before the shift (company rule APPROVAL / NONE): not counted, apart from approved on duty / corrections.
  let earlyStart: AttendanceDayResult['earlyStart'] = null;
  if (w.workingDay && w.earlyWork && w.earlyWork !== 'COUNT') {
    const held = minus([{ from: windowStart, to: Math.min(w.earlyFrom ?? w.start, w.start) }], w.earlyApproved ?? []);
    const early = within(inside, held);
    const ms = total(early);
    if (ms >= MIN) {
      earlyStart = { from: early[0].from, to: early[early.length - 1].to, minutes: toMin(ms) };
      inside = minus(inside, held);
    }
  }
  const of = (kind: OutingKind) => counted.filter((c) => c.kind === kind).map((c) => c.span);
  const official = of('OFFICIAL');
  const personal = of('PERSONAL');
  const unexplained = of('UNEXPLAINED');
  const spanEnd = Math.max(last?.to ?? 0, ...counted.map((c) => c.span.to));
  const noSignal = firstIn === null ? [] : merged(gaps.map((g) => ({ from: Math.max(g.from, firstIn), to: Math.min(g.to, spanEnd) })).filter((g) => g.to > g.from));

  const onSiteMin = toMin(total(inside) - overlap(inside, noSignal));
  const officialMin = toMin(total(official));
  const personalMin = toMin(total(personal) - overlap(personal, noSignal));
  const unexplainedMin = toMin(total(unexplained) - overlap(unexplained, noSignal));
  const noSignalMin = toMin(total(noSignal) - overlap(noSignal, official));
  const workedMin = onSiteMin + officialMin;

  const finished = now >= w.end;
  const running = now < windowEnd;
  const silent = open && gaps.some((g) => g.from <= until && g.to >= until);
  const state: AttendanceLiveState | null = !running || firstIn === null ? null : silent ? 'NO_SIGNAL' : open ? 'INSIDE' : now < w.end ? 'OUT' : null;
  const finalOuting = outings.length && outings[outings.length - 1].returnedAt === null ? outings[outings.length - 1] : null;
  const earlyMin = finished && lastOut !== null && lastOut < w.end && finalOuting?.kind !== 'OFFICIAL' ? toMin(w.end - lastOut) : 0;
  // Overtime: only time worked after the shift end, and only what is beyond a full shift in total, so coming late and
  // staying late to make up for it is not overtime. Under OVERTIME_MIN_MIN it doesn't count.
  const afterEndMin = toMin(overlap(inside, [{ from: w.end, to: windowEnd }]) - overlap(noSignal, [{ from: w.end, to: windowEnd }]));
  let extraMin = Math.min(afterEndMin, Math.max(0, workedMin - toMin(w.end - w.start)));
  // Overtime needs approval: only the part within approved on duty counts; the rest is held for the admin.
  let overtimeHeld: AttendanceDayResult['overtimeHeld'] = null;
  if (w.overtimeApproval && w.overtimeOn !== false && finished && extraMin > 0) {
    const after = within(inside, [{ from: w.end, to: windowEnd }]);
    const okMin = toMin(total(within(after, w.earlyApproved ?? [])));
    const held = minus(after, w.earlyApproved ?? []);
    if (extraMin - okMin >= (w.overtimeMinMin ?? OVERTIME_MIN_MIN) && held.length) overtimeHeld = { from: held[0].from, to: held[held.length - 1].to, minutes: extraMin - Math.min(okMin, extraMin) };
    extraMin = Math.min(extraMin, okMin);
  }
  const overtimeMin = w.overtimeOn !== false && finished && extraMin > 0 && extraMin >= (w.overtimeMinMin ?? OVERTIME_MIN_MIN) ? extraMin : 0;
  const lateMin = firstIn !== null && firstIn > w.grace ? toMin(firstIn - w.grace) : 0;
  const base = {
    firstIn,
    lastOut,
    onSiteMin,
    workedMin,
    officialMin,
    personalMin,
    unexplainedMin,
    noSignalMin,
    site: first?.site ?? null,
    earlyMin,
    overtimeMin,
    state,
    carriedOver,
    inFix: carriedOver ? null : (first?.enterFix ?? null),
    outFix: open ? null : (last?.exitFix ?? null),
    earlyStart,
    overtimeHeld,
    outings,
  };
  if (!w.workingDay) {
    // Work on a company holiday is all overtime (when the company counts overtime and it reaches the minimum).
    const holidayOt = w.holiday && w.overtimeOn !== false && workedMin >= (w.overtimeMinMin ?? OVERTIME_MIN_MIN) ? workedMin : 0;
    return { ...base, status: 'DAY_OFF', halfDay: false, lateMin: 0, earlyMin: 0, overtimeMin: holidayOt };
  }
  if (firstIn === null) {
    const status: AttendanceStatus = now < w.grace ? 'UPCOMING' : now < w.end ? 'NOT_ARRIVED' : 'ABSENT';
    return { ...base, status, halfDay: false, lateMin: 0 };
  }
  const arrived: AttendanceStatus = lateMin > 0 ? 'LATE' : 'PRESENT';
  if (!finished) return { ...base, status: arrived, halfDay: false, lateMin };
  // A shift shorter than the limits can still be a full day.
  const fullNeed = Math.min(w.fullDayMin, toMin(w.end - w.start));
  const halfNeed = Math.min(w.halfDayMin, fullNeed);
  if (workedMin < halfNeed) return { ...base, status: 'ABSENT', halfDay: false, lateMin };
  return { ...base, status: arrived, halfDay: workedMin < fullNeed, lateMin };
}

/** Periods without phone data within [from, to], from the time of the first and last data and the long pauses between. */
export function signalGaps(pauses: TimeSpan[], firstAt: number | null, lastAt: number | null, from: number, to: number, minMs: number): TimeSpan[] {
  if (to <= from) return [];
  if (firstAt === null || lastAt === null) return [{ from, to }];
  const out = pauses.filter((p) => p.to - p.from >= minMs);
  if (firstAt - from >= minMs) out.unshift({ from, to: firstAt });
  if (to - lastAt >= minMs) out.push({ from: lastAt, to });
  return out;
}

/** The shift a person is on: their own shift, else their branch's, else the default one. */
export function shiftOf(s: AttendanceSettingsDto, objectId: string, branchId: string | null): { name: string; days: number[]; startMin: number; endMin: number; breakMin: number; travelMaxMin: number } {
  const shift = s.shifts.find((x) => x.objectIds.includes(objectId)) ?? (branchId ? s.shifts.find((x) => x.branchIds.includes(branchId)) : undefined);
  // A shift's own break / travel minutes win; empty = the company setting.
  const breakMin = shift?.breakMin ?? s.breakMin ?? 0;
  const travelMaxMin = shift?.travelMaxMin ?? s.travelMaxMin ?? 0;
  return shift ? { name: shift.name, days: shift.days, startMin: shift.startMin, endMin: shift.endMin, breakMin, travelMaxMin } : { name: 'Default', days: s.days, startMin: s.startMin, endMin: s.endMin, breakMin, travelMaxMin };
}

/** A phone's work hours (company time): working days 0 = Sunday … 6 = Saturday and minutes after midnight; end < start = past midnight. */
export interface WorkWindow {
  days: number[];
  startMin: number;
  endMin: number;
}

/**
 * Privacy hours for one person: their shift widened by the margin on both sides, or null when the company tracks all
 * the time. A window that would cover the whole day is also null.
 */
export function workWindowFor(s: AttendanceSettingsDto, objectId: string, branchId: string | null): WorkWindow | null {
  if (!s.enabled || !s.trackWorkHoursOnly) return null;
  const shift = shiftOf(s, objectId, branchId);
  if (!shift.days.length) return null;
  const margin = Math.max(0, Math.min(240, s.workHoursMarginMin ?? 60));
  const len = ((shift.endMin - shift.startMin + 1440) % 1440 || 1440) + 2 * margin;
  if (len >= 1440) return null;
  return { days: [...shift.days].sort(), startMin: (shift.startMin - margin + 1440) % 1440, endMin: (shift.endMin + margin) % 1440 };
}

/**
 * Outside the work window at local weekday dow (0 = Sunday) and minute of day. A window past midnight belongs to the
 * day it starts on (Monday 22:00–06:00 covers Tuesday 03:00).
 */
export function isOffDuty(w: WorkWindow | null | undefined, dow: number, minute: number): boolean {
  if (!w) return false;
  if (w.endMin > w.startMin) return !(w.days.includes(dow) && minute >= w.startMin && minute < w.endMin);
  if (minute >= w.startMin) return !w.days.includes(dow);
  if (minute < w.endMin) return !w.days.includes((dow + 6) % 7);
  return true;
}

/**
 * The tracking window a phone gets for its person's attendance mode (null = track all the time):
 * OFFICE none; FIELD only while checked in; AUTO_PRIVATE around the shift (± the work hours margin) until the person
 * has left for the day; AUTO the company's privacy hours, if on.
 */
export function trackingWindowFor(s: AttendanceSettingsDto, objectId: string, branchId: string | null, now: { punchedIn: boolean; leftForTheDay: boolean }): WorkWindow | null {
  const mode = s.enabled ? modeOf(s, objectId, branchId) : 'AUTO';
  if (mode === 'OFFICE') return NO_TRACKING_WINDOW;
  if (mode === 'FIELD') return now.punchedIn ? null : NO_TRACKING_WINDOW;
  if (mode === 'AUTO_PRIVATE') return now.leftForTheDay ? NO_TRACKING_WINDOW : workWindowFor({ ...s, trackWorkHoursOnly: true }, objectId, branchId);
  return workWindowFor(s, objectId, branchId);
}

/** Whether a work site counts for a person: their own branch's, one without a branch, or any if allowed. */
export function siteCountsFor(s: Pick<AttendanceSettingsDto, 'anyBranchObjectIds' | 'otherBranchSites'>, objectId: string, branchId: string | null, siteBranchId: string | null): boolean {
  if (s.otherBranchSites !== false) return true;
  return !branchId || !siteBranchId || siteBranchId === branchId || s.anyBranchObjectIds.includes(objectId);
}

function hoursError(startMin: number, endMin: number, days: number[]): string | null {
  if (!Array.isArray(days) || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return 'Invalid day';
  if (![startMin, endMin].every((m) => Number.isInteger(m) && m >= 0 && m < 1440)) return 'Invalid time';
  if (endMin <= startMin) return 'The end time must be after the start time';
  return null;
}

export function attendanceSettingsError(s: AttendanceSettingsDto): string | null {
  if (s.earlyWork !== undefined && !EARLY_WORK_RULES.includes(s.earlyWork)) return 'Choose how work before the shift counts';
  if (s.attendanceMode !== undefined && !ATTENDANCE_MODES.includes(s.attendanceMode)) return 'Choose how attendance is taken';
  for (const o of s.modeOverrides ?? []) if (!ATTENDANCE_MODES.includes(o.mode) || !Array.isArray(o.branchIds) || !Array.isArray(o.objectIds)) return 'Check the attendance mode for branches and staff';
  if (s.placeProof !== undefined && (!Array.isArray(s.placeProof) || !s.placeProof.length || s.placeProof.some((p) => !PLACE_PROOFS.includes(p)))) return 'Tick at least one way to prove the work site';
  if (s.placeProof?.includes('WIFI') && !(s.officeWifi ?? []).some((w) => wifiNameKey(w.name))) return 'Add the office Wi-Fi name, or untick Office Wi-Fi';
  if ((s.officeWifi ?? []).some((w) => !wifiNameKey(w.name) || w.name.length > 64)) return 'Wi-Fi names are 1–64 characters';
  if (s.checkInOpensMin != null && (!Number.isInteger(s.checkInOpensMin) || s.checkInOpensMin < 0 || s.checkInOpensMin > 240)) return 'Check In opens 0–240 minutes before the shift';
  if (s.earlyGraceMin !== undefined && (!Number.isInteger(s.earlyGraceMin) || s.earlyGraceMin < 0 || s.earlyGraceMin > 120)) return 'Early minutes that always count must be 0–120';
  if (s.enabled && !s.geofenceIds.length) return 'Choose at least one work-site geofence';
  const hours = hoursError(s.startMin, s.endMin, s.days);
  if (hours) return hours;
  if (!Number.isInteger(s.graceMin) || s.graceMin < 0 || s.graceMin > 180) return 'Grace must be 0–180 minutes';
  if (!Number.isInteger(s.shortExitMin) || s.shortExitMin < 0 || s.shortExitMin > 60) return 'Short exit must be 0–60 minutes';
  if (!Number.isInteger(s.noSignalMin) || s.noSignalMin < 15 || s.noSignalMin > 240) return 'No signal must be 15–240 minutes';
  if (!Number.isInteger(s.outReminderMin) || s.outReminderMin < 0 || s.outReminderMin > 720) return 'The reminder must be 0–720 minutes';
  if (s.travelMaxMin !== undefined && (!Number.isInteger(s.travelMaxMin) || s.travelMaxMin < 0 || s.travelMaxMin > 480)) return 'Travel between sites must be 0–480 minutes';
  if (s.breakMin !== undefined && (!Number.isInteger(s.breakMin) || s.breakMin < 0 || s.breakMin > 180)) return 'The break allowance must be 0–180 minutes';
  if (s.overtimeMinMin !== undefined && (!Number.isInteger(s.overtimeMinMin) || s.overtimeMinMin < 0 || s.overtimeMinMin > 240)) return 'The overtime minimum must be 0–240 minutes';
  if (!Number.isInteger(s.halfDayMin) || !Number.isInteger(s.fullDayMin) || s.halfDayMin < 0 || s.fullDayMin > 1440 || s.halfDayMin > s.fullDayMin) return 'Half day hours cannot be more than full day hours';
  const names = new Set<string>();
  for (const shift of s.shifts) {
    const name = typeof shift.name === 'string' ? shift.name.trim() : '';
    if (!name) return 'Every shift needs a name';
    if (name.length > 60) return 'Shift names can be 60 characters at most';
    if (names.has(name.toLowerCase())) return 'Shift names must be different';
    names.add(name.toLowerCase());
    const error = hoursError(shift.startMin, shift.endMin, shift.days);
    if (error) return error;
    if (shift.breakMin != null && (!Number.isInteger(shift.breakMin) || shift.breakMin < 0 || shift.breakMin > 180)) return 'The break allowance must be 0–180 minutes';
    if (shift.travelMaxMin != null && (!Number.isInteger(shift.travelMaxMin) || shift.travelMaxMin < 0 || shift.travelMaxMin > 480)) return 'Travel between sites must be 0–480 minutes';
  }
  return null;
}
