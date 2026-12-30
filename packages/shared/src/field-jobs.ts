/**
 * Field jobs (company add-on `fieldJobs`, Platform → Companies → Edit): work orders assigned to staff phones (Tracker
 * app). Generic for any field work: service visits, deliveries, sales calls, collections, inspections. The company
 * defines its own job types: the form staff fill in, the proof needed to close a job and the messages its customers get.
 *
 * Status flow: ASSIGNED → ACCEPTED → ON_THE_WAY → ARRIVED → IN_PROGRESS → COMPLETED, or FAILED ("could not complete")
 * from any open step. UNASSIGNED waits for someone; PENDING_APPROVAL is a job staff created themselves (a walk-in) until
 * an admin approves (→ the creator's ASSIGNED / ACCEPTED) or rejects (REJECTED). CANCELLED by the admin at any open step.
 * ARRIVED is also set automatically when the assignee's phone reaches the job's place (radius) on the way.
 */

export const JOB_STATUSES = ['PENDING_APPROVAL', 'UNASSIGNED', 'ASSIGNED', 'ACCEPTED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'CANCELLED', 'REJECTED'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  PENDING_APPROVAL: 'Waiting for approval',
  UNASSIGNED: 'Not assigned',
  ASSIGNED: 'Assigned',
  ACCEPTED: 'Accepted',
  ON_THE_WAY: 'On the way',
  ARRIVED: 'Arrived',
  IN_PROGRESS: 'Working',
  COMPLETED: 'Completed',
  FAILED: 'Could not complete',
  CANCELLED: 'Cancelled',
  REJECTED: 'Rejected',
};

/** Statuses that are finished (nothing more happens). */
export const JOB_CLOSED: readonly JobStatus[] = ['COMPLETED', 'FAILED', 'CANCELLED', 'REJECTED'];
/** Statuses the assignee is working through (shown on the phone, tracked for arrival). */
export const JOB_ACTIVE: readonly JobStatus[] = ['ASSIGNED', 'ACCEPTED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'];

/** What the staff member's phone may move a job to, from each status. */
export const JOB_PHONE_NEXT: Partial<Record<JobStatus, JobStatus[]>> = {
  ASSIGNED: ['ACCEPTED', 'ON_THE_WAY', 'REJECTED'],
  ACCEPTED: ['ON_THE_WAY', 'ARRIVED', 'FAILED'],
  ON_THE_WAY: ['ARRIVED', 'FAILED'],
  ARRIVED: ['IN_PROGRESS', 'COMPLETED', 'FAILED'],
  IN_PROGRESS: ['COMPLETED', 'FAILED'],
};

/** The big button on the phone for each status. */
export const JOB_NEXT_STEP: Partial<Record<JobStatus, { to: JobStatus; label: string }>> = {
  ASSIGNED: { to: 'ACCEPTED', label: 'Accept job' },
  ACCEPTED: { to: 'ON_THE_WAY', label: 'Start travel' },
  ON_THE_WAY: { to: 'ARRIVED', label: "I've arrived" },
  ARRIVED: { to: 'IN_PROGRESS', label: 'Start work' },
  IN_PROGRESS: { to: 'COMPLETED', label: 'Complete job' },
};

export const JOB_PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'] as const;
export type JobPriority = (typeof JOB_PRIORITIES)[number];
export const JOB_PRIORITY_LABELS: Record<JobPriority, string> = { LOW: 'Low', NORMAL: 'Normal', HIGH: 'High', URGENT: 'Urgent' };

/** How each kind of proof is used by a job type. */
export const PROOF_MODES = ['OFF', 'OPTIONAL', 'REQUIRED'] as const;
export type ProofMode = (typeof PROOF_MODES)[number];

export interface JobProofRules {
  photo: ProofMode;
  /** Minimum photos when photo = REQUIRED. */
  minPhotos: number;
  note: ProofMode;
  /** Customer signs on the phone screen. */
  signature: ProofMode;
  /** A 6-digit code sent to the customer's mobile; staff type it to close the job. */
  customerOtp: ProofMode;
  /** Completing is refused unless the phone is within the job's radius (= placeCheck BLOCK). */
  mustBeOnSite: boolean;
  /** Arrived / Completed away from the job place: BLOCK = refused, FLAG = allowed and marked for the admin, OFF = not checked. */
  placeCheck: JobPlaceCheck;
}

export type JobPlaceCheck = 'BLOCK' | 'FLAG' | 'OFF';

/** Arrived and Completed less than this apart → "Done too fast". */
export const JOB_TOO_FAST_SEC = 60;

/** The circle used for the place check: the job's radius, never under 100 m (GPS error). */
export function jobPlaceRadiusM(radiusM: number): number {
  return Math.max(radiusM, 100);
}

export const DEFAULT_PROOF: JobProofRules = { photo: 'OPTIONAL', minPhotos: 1, note: 'OPTIONAL', signature: 'OFF', customerOtp: 'OFF', mustBeOnSite: false, placeCheck: 'FLAG' };

/** Custom form fields of a job type (filled on the phone when completing). */
export const JOB_FIELD_TYPES = ['TEXT', 'NUMBER', 'YES_NO', 'CHOICE', 'MULTI_CHOICE', 'DATE', 'AMOUNT'] as const;
export type JobFieldType = (typeof JOB_FIELD_TYPES)[number];
export const JOB_FIELD_TYPE_LABELS: Record<JobFieldType, string> = {
  TEXT: 'Text',
  NUMBER: 'Number',
  YES_NO: 'Yes / No',
  CHOICE: 'Choose one',
  MULTI_CHOICE: 'Choose many',
  DATE: 'Date',
  AMOUNT: 'Amount (₹)',
};

export interface JobFieldDef {
  /** Stable key within the type (letters, digits, _). */
  id: string;
  label: string;
  type: JobFieldType;
  required: boolean;
  /** CHOICE / MULTI_CHOICE. */
  options?: string[];
}

export const JOB_FIELDS_MAX = 30;

/** Customer messages: which channels, at which steps. */
export const JOB_NOTIFY_CHANNELS = ['SMS', 'EMAIL', 'ARATTAI'] as const;
export type JobNotifyChannel = (typeof JOB_NOTIFY_CHANNELS)[number];
export const JOB_NOTIFY_STEPS = ['ASSIGNED', 'ON_THE_WAY', 'ARRIVED', 'COMPLETED', 'FAILED'] as const;
export type JobNotifyStep = (typeof JOB_NOTIFY_STEPS)[number];

export interface JobNotifyRules {
  channels: JobNotifyChannel[];
  steps: JobNotifyStep[];
  /** "On the way" message carries a live tracking link (expires when the job is closed or after 4 h). */
  trackingLink: boolean;
}

export const DEFAULT_NOTIFY: JobNotifyRules = { channels: [], steps: ['ON_THE_WAY', 'COMPLETED'], trackingLink: true };

export interface JobTypeDto {
  id: string;
  name: string;
  /** #rrggbb for the board and map. */
  color: string;
  /** Planned time on site, minutes. */
  durationMin: number;
  proof: JobProofRules;
  fields: JobFieldDef[];
  notify: JobNotifyRules;
  isActive: boolean;
  sortOrder: number;
}

export interface JobCustomerDto {
  id: string;
  name: string;
  contactName: string | null;
  mobile: string | null;
  email: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  /** Arrival radius, metres. */
  radiusM: number;
  branchId: string | null;
  notes: string | null;
  isActive: boolean;
  /** Jobs so far (list only). */
  jobCount?: number;
  lastJobAt?: string | null;
}

export const JOB_RADIUS_DEFAULT_M = 150;
export const JOB_RADIUS_MIN_M = 30;
export const JOB_RADIUS_MAX_M = 2000;

export interface JobPhotoDto {
  id: string;
  kind: 'PHOTO' | 'SIGNATURE';
  width: number;
  height: number;
  takenAt: string;
  lat: number | null;
  lng: number | null;
}

export interface JobEventDto {
  at: string;
  status: JobStatus;
  /** Who: a user name or the staff member's name. */
  by: string | null;
  note: string | null;
  lat: number | null;
  lng: number | null;
  /** Set by the system (arrival by GPS, approval). */
  auto: boolean;
  /** Metres from the job place (null = no job pin or no GPS on that step). */
  distM: number | null;
  /** Outside the job circle. */
  away: boolean;
}

export interface JobDto {
  id: string;
  /** JOB-0042 */
  number: string;
  typeId: string;
  typeName: string;
  typeColor: string;
  title: string;
  description: string | null;
  status: JobStatus;
  statusLabel: string;
  priority: JobPriority;
  customerId: string | null;
  customerName: string | null;
  contactName: string | null;
  contactMobile: string | null;
  contactEmail: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  radiusM: number;
  branchId: string | null;
  /** YYYY-MM-DD (company time zone). */
  day: string;
  /** Minutes after midnight; null = any time that day. */
  windowFrom: number | null;
  windowTo: number | null;
  assigneeId: string | null;
  assigneeName: string | null;
  createdAt: string;
  createdBy: string | null;
  /** Staff created it on the phone. */
  byStaff: boolean;
  acceptedAt: string | null;
  startedAt: string | null;
  arrivedAt: string | null;
  workStartedAt: string | null;
  completedAt: string | null;
  /** FAILED / REJECTED / CANCELLED: why. */
  closeReason: string | null;
  /** Could not complete: the day the customer asked us to come back. */
  retryDay?: string | null;
  /** Visiting order set by the office (Plan a route); null = phone picks the best order. */
  routeSeq?: number | null;
  /** The office has handled this not-done job. */
  followedUpAt?: string | null;
  note: string | null;
  answers: Record<string, unknown>;
  photoCount: number;
  hasSignature: boolean;
  otpVerified: boolean;
  /** Travel ON_THE_WAY → ARRIVED, km (when the phone tracked it). */
  travelKm: number | null;
  /** ARRIVED → COMPLETED / FAILED, minutes. */
  onSiteMin: number | null;
  /** Finished after the window's end (or after the day). */
  late: boolean;
  /** Customer rating 1–5 from the completion message link, if given. */
  rating: number | null;
  /** Metres from the job place when Arrived / Completed was tapped (null = no job pin or no phone GPS). */
  arrivedDistM: number | null;
  completedDistM: number | null;
  /** Completed (or arrived) outside the job circle. */
  awayFromPlace: boolean;
  /** Arrived → Completed in under a minute. */
  doneTooFast: boolean;
  /** Money collected at the job (rupees), how, and the receipt / UTR number. */
  collected: number | null;
  collectMethod: CollectMethod | null;
  collectRef: string | null;
  /** Order taken at the visit. */
  orderItems: JobOrderItem[];
  /** Made by a recurring plan. */
  planId: string | null;
}

export const COLLECT_METHODS = ['CASH', 'UPI', 'CHEQUE', 'CARD', 'OTHER'] as const;
export type CollectMethod = (typeof COLLECT_METHODS)[number];
export const COLLECT_METHOD_LABELS: Record<CollectMethod, string> = { CASH: 'Cash', UPI: 'UPI', CHEQUE: 'Cheque', CARD: 'Card', OTHER: 'Other' };

export interface JobOrderItem {
  name: string;
  qty: number;
  /** Rupees per unit (0 = not priced). */
  rate: number;
}

export const JOB_ORDER_MAX_ITEMS = 50;

/** Staff expense claims. */
export const STAFF_EXPENSE_CATEGORIES = ['FOOD', 'FUEL', 'TRAVEL', 'PARKING_TOLL', 'STAY', 'PHONE', 'MATERIAL', 'OTHER'] as const;
export type StaffExpenseCategory = (typeof STAFF_EXPENSE_CATEGORIES)[number];
export const STAFF_EXPENSE_CATEGORY_LABELS: Record<StaffExpenseCategory, string> = { FOOD: 'Food', FUEL: 'Fuel', TRAVEL: 'Bus / auto / train', PARKING_TOLL: 'Parking / toll', STAY: 'Stay', PHONE: 'Phone / data', MATERIAL: 'Material / parts', OTHER: 'Other' };
export type StaffExpenseStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAID';
export const STAFF_EXPENSE_STATUS_LABELS: Record<StaffExpenseStatus, string> = { PENDING: 'Waiting', APPROVED: 'Approved', REJECTED: 'Rejected', PAID: 'Paid' };
/** One claim at most (rupees). */
export const STAFF_EXPENSE_MAX_RUPEES = 100_000;
/** Warnings shown to the admin next to a claim (they never block it). */
export type StaffExpenseFlag = 'NO_BILL' | 'LATE' | 'REPEAT';
export const STAFF_EXPENSE_FLAG_LABELS: Record<StaffExpenseFlag, string> = { NO_BILL: 'No bill photo', LATE: 'Sent late', REPEAT: 'Same as another claim' };
export type StaffExpensePayMethod = 'CASH' | 'UPI' | 'BANK';
export const STAFF_EXPENSE_PAY_METHODS: StaffExpensePayMethod[] = ['CASH', 'UPI', 'BANK'];
export const STAFF_EXPENSE_PAY_METHOD_LABELS: Record<StaffExpensePayMethod, string> = { CASH: 'Cash', UPI: 'UPI', BANK: 'Bank transfer' };

export interface StaffExpenseDto {
  id: string;
  objectId: string;
  name: string | null;
  day: string;
  category: StaffExpenseCategory;
  /** Rupees. */
  amount: number;
  note: string | null;
  jobId: string | null;
  jobNumber: string | null;
  hasPhoto: boolean;
  status: StaffExpenseStatus;
  decisionNote: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
  /** Warnings for the admin (older servers: absent). */
  flags?: StaffExpenseFlag[];
  approvedBy?: string | null;
  approvedAt?: string | null;
  paidBy?: string | null;
  paidAt?: string | null;
  payMethod?: StaffExpensePayMethod | null;
  payRef?: string | null;
}

/** Admin: one row per staff member for a period (GET /jobs/expenses/summary). Rupees. */
export interface StaffExpenseSummaryRowDto {
  objectId: string;
  name: string | null;
  claims: number;
  /** Everything sent, except rejected. */
  claimed: number;
  pending: number;
  /** Approved and not yet paid. */
  toPay: number;
  paid: number;
  rejected: number;
}

export interface StaffExpenseSummaryDto {
  rows: StaffExpenseSummaryRowDto[];
  totals: Omit<StaffExpenseSummaryRowDto, 'objectId' | 'name'>;
}

/** Phone: the employee's claims for a month (GET /tracker/v1/expenses?month=YYYY-MM). */
export interface PhoneStaffExpensesDto {
  enabled: boolean;
  month: string;
  claims: StaffExpenseDto[];
  totals: { pending: number; approved: number; paid: number; rejected: number };
}

export interface JobDetailDto extends JobDto {
  type: JobTypeDto;
  events: JobEventDto[];
  photos: JobPhotoDto[];
}

export interface JobListDto {
  jobs: JobDto[];
  total: number;
  /** Counts per status for the whole filter (ignoring the status filter). */
  counts: Partial<Record<JobStatus, number>>;
}

export interface JobSettingsDto {
  /** Staff may create their own jobs on the phone (they wait for approval). */
  staffCanCreate: boolean;
  /** Staff may reject (hand back) an assigned job. */
  staffCanReject: boolean;
  /** Arrival is set automatically when the phone reaches the job's place. */
  autoArrive: boolean;
  /** Prefix of job numbers, e.g. JOB. */
  numberPrefix: string;
  /** Ready-made "could not complete" reasons shown on the phone (empty list = DEFAULT_FAIL_REASONS). */
  failReasons: string[];
  /** Web: tick several jobs and assign them in one go (company switch, off by default). */
  assignMany: boolean;
  /** Company UPI ID for the payment QR on the staff phone (e.g. shop@okaxis); empty = no QR. */
  upiId?: string | null;
  /** Name the customer sees in their UPI app. */
  upiName?: string | null;
  /** Web: cash each staff member collected per day, and "Mark received" when handed over. */
  cashHandover?: boolean;
}

/** Shown on the phone when a company has not written its own list. Generic for any kind of field work. */
export const DEFAULT_FAIL_REASONS = ['Customer not available', 'Customer asked to come another day', 'Need a part / material', 'Wrong or incomplete address', 'Customer refused', 'Ran out of time'];
export const FAIL_REASONS_MAX = 12;
/** The reason list the phone shows: the company's own, else the defaults. */
export const failReasonsOf = (s: Pick<JobSettingsDto, 'failReasons'> | null | undefined): string[] => (s?.failReasons?.length ? s.failReasons : DEFAULT_FAIL_REASONS);

export const DEFAULT_JOB_SETTINGS: JobSettingsDto = { staffCanCreate: true, staffCanReject: true, autoArrive: true, numberPrefix: 'JOB', failReasons: [], assignMany: false, upiId: null, upiName: null, cashHandover: false };

/** UPI ID shape: name@bank. */
export const UPI_ID_RE = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/;

/** UPI payment link for a QR (amount in rupees, note = job number). */
export function upiLink(upiId: string, name: string | null | undefined, amount: number, note: string): string {
  const q = [`pa=${encodeURIComponent(upiId)}`, `pn=${encodeURIComponent((name || upiId).slice(0, 50))}`, `am=${amount.toFixed(2)}`, 'cu=INR', `tn=${encodeURIComponent(note.slice(0, 50))}`];
  return `upi://pay?${q.join('&')}`;
}

/** Web "Routes today": one row per staff member with their jobs in visiting order. */
export interface RoutesTodayDto {
  day: string;
  staff: {
    objectId: string;
    name: string;
    jobs: (Pick<JobDto, 'id' | 'number' | 'title' | 'customerName' | 'status' | 'windowFrom' | 'lat' | 'lng' | 'routeSeq'>)[];
    done: number;
    notDone: number;
    open: number;
    /** Straight-line km along the stops in order. */
    km: number;
    /** Jobs not started 15 min after their time. */
    late: number;
    /** Last known place of the phone. */
    at: { lat: number; lng: number; at: string } | null;
  }[];
}

/** Web "Cash handover": money each staff member collected on a day. */
export interface CashDayDto {
  day: string;
  staff: { objectId: string; name: string; jobs: number; cash: number; upi: number; other: number; received: { amount: number; byName: string | null; at: string; note: string | null } | null }[];
}


/** Web "Needs action": jobs the office should look at now. */
export interface JobsNeedActionDto {
  /** Could not be completed and not yet followed up (last 14 days). */
  failed: JobDto[];
  /** Nobody assigned, for today or earlier (or tomorrow). */
  unassigned: JobDto[];
  /** Assigned for today but not started 15 minutes after the booked time, or left over from earlier days. */
  late: JobDto[];
}

/** Staff member for the assign drop-down / dispatch: where they are and how busy. */
export interface JobStaffDto {
  objectId: string;
  name: string;
  branchId: string | null;
  lat: number | null;
  lng: number | null;
  lastSeenAt: string | null;
  /** Open jobs today. */
  openToday: number;
  doneToday: number;
  /** Distance to the job (dispatch suggestions), km. */
  distanceKm?: number | null;
  /** Rough drive time to the job, minutes (straight line × 1.4 at 25 km/h). */
  etaMin?: number | null;
  /** On approved leave (or tour / WFH) today: not offered first. */
  onLeave?: boolean;
  /** At a job place right now (Arrived / Working). */
  busyNow?: boolean;
  /** Phone location older than 30 minutes or none. */
  stale?: boolean;
  /** The best pick for this job: free, nearest, fewest open jobs. */
  suggested?: boolean;
}

/** Recurring jobs (AMC contracts, regular visits). */
export const JOB_PLAN_EVERY = ['WEEK', 'MONTH', 'QUARTER', 'HALF_YEAR', 'YEAR'] as const;
export type JobPlanEvery = (typeof JOB_PLAN_EVERY)[number];
export const JOB_PLAN_EVERY_LABELS: Record<JobPlanEvery, string> = { WEEK: 'Every week', MONTH: 'Every month', QUARTER: 'Every 3 months', HALF_YEAR: 'Every 6 months', YEAR: 'Every year' };
/** Jobs of a plan are made this many days before their date, so staff and customers see them in time. */
export const JOB_PLAN_AHEAD_DAYS = 7;

/** The k-th date of a plan (k = 0 is the start), keeping the start's day of the month (31 → the month's last day). */
export function planOccurrence(startDay: string, every: JobPlanEvery, k: number): string {
  const [y, m, d] = startDay.split('-').map(Number);
  if (every === 'WEEK') {
    const t = new Date(Date.UTC(y, m - 1, d + 7 * k));
    return t.toISOString().slice(0, 10);
  }
  const months = { MONTH: 1, QUARTER: 3, HALF_YEAR: 6, YEAR: 12 }[every] * k;
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}

export interface JobPlanDto {
  id: string;
  name: string;
  every: JobPlanEvery;
  startDay: string;
  endDay: string | null;
  nextDay: string;
  jobsCreated: number;
  isActive: boolean;
  title: string;
  typeName: string | null;
  customerName: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  /** The plan has run past its end date. */
  finished: boolean;
}

/** Phone: the employee's jobs (GET /tracker/v1/jobs). */
/** The staff member's past jobs for one month (or one customer's last 12 months), newest first. */
export interface PhoneJobHistoryDto {
  enabled: boolean;
  month: string;
  /** Set when the list is one customer's history. */
  customer: string | null;
  jobs: JobDetailDto[];
  totals: { done: number; notDone: number; collected: number; onTimePct: number | null; avgOnSiteMin: number | null };
}

export interface PhoneJobsDto {
  /** The company has field jobs. */
  enabled: boolean;
  staffCanCreate: boolean;
  staffCanReject: boolean;
  /** Ready-made "could not complete" reasons (v1.46; older servers: absent → free text only). */
  failReasons?: string[];
  day: string;
  /** Today's and overdue open jobs first, then today's closed ones. */
  jobs: JobDetailDto[];
  types: JobTypeDto[];
  customers: Pick<JobCustomerDto, 'id' | 'name' | 'address' | 'lat' | 'lng' | 'mobile'>[];
  /** Today's open jobs in the shortest order from where the phone is (when it sent lat / lng). */
  route?: { ids: string[]; km: number; fixed?: boolean } | null;
  /** Company UPI ID for the payment QR (v1.47). */
  upi?: { id: string; name: string | null } | null;
}

/**
 * Shortest visiting order (straight lines): nearest next stop, then 2-opt swaps. Stops without a place are left out.
 * Good for up to a few dozen stops a day.
 */
export function orderStops<T extends { id: string; lat: number; lng: number }>(start: { lat: number; lng: number }, stops: T[]): { ids: string[]; km: number } {
  const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => jobDistanceM(a, b) / 1000;
  const left = [...stops];
  const path: T[] = [];
  let at = start;
  while (left.length) {
    let best = 0;
    for (let i = 1; i < left.length; i++) if (km(at, left[i]) < km(at, left[best])) best = i;
    at = left[best];
    path.push(left.splice(best, 1)[0]);
  }
  const pts = [start, ...path];
  const len = (p: { lat: number; lng: number }[]) => p.slice(1).reduce((n, x, i) => n + km(p[i], x), 0);
  for (let improved = true, rounds = 0; improved && rounds < 50; rounds++) {
    improved = false;
    for (let i = 1; i < pts.length - 1; i++)
      for (let j = i + 1; j < pts.length; j++) {
        const next = [...pts.slice(0, i), ...pts.slice(i, j + 1).reverse(), ...pts.slice(j + 1)];
        if (len(next) + 1e-9 < len(pts)) {
          pts.splice(0, pts.length, ...next);
          improved = true;
        }
      }
  }
  return { ids: (pts.slice(1) as T[]).map((p) => p.id), km: Math.round(len(pts) * 10) / 10 };
}

export const JOB_TITLE_MAX = 120;
export const JOB_NOTE_MAX = 1000;
export const JOB_PHOTOS_MAX = 10;

/** Job number shown to people. */
export function jobNumber(prefix: string, n: number): string {
  return `${prefix || 'JOB'}-${String(n).padStart(4, '0')}`;
}

/** Checks a job type's custom form (returns an error or null). */
export function checkJobFields(fields: JobFieldDef[]): string | null {
  if (fields.length > JOB_FIELDS_MAX) return `A job type can have ${JOB_FIELDS_MAX} fields at most`;
  const ids = new Set<string>();
  for (const f of fields) {
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(f.id)) return `Field "${f.label}" has an invalid key`;
    if (ids.has(f.id)) return `Two fields share the key "${f.id}"`;
    ids.add(f.id);
    if (!f.label.trim()) return 'Every field needs a label';
    if ((f.type === 'CHOICE' || f.type === 'MULTI_CHOICE') && !(f.options ?? []).filter((o) => o.trim()).length) return `Field "${f.label}" needs options`;
  }
  return null;
}

/** Checks a phone's answers against a job type's form; returns cleaned answers or throws a message. */
export function cleanJobAnswers(fields: JobFieldDef[], raw: Record<string, unknown>, completing: boolean): { answers: Record<string, unknown>; error: string | null } {
  const answers: Record<string, unknown> = {};
  for (const f of fields) {
    const v = raw[f.id];
    const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
    if (empty) {
      if (completing && f.required) return { answers, error: `Fill in "${f.label}"` };
      continue;
    }
    switch (f.type) {
      case 'NUMBER':
      case 'AMOUNT': {
        const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
        if (!Number.isFinite(n)) return { answers, error: `"${f.label}" must be a number` };
        answers[f.id] = n;
        break;
      }
      case 'YES_NO':
        answers[f.id] = v === true || v === 'true' || v === 'yes';
        break;
      case 'CHOICE':
        if (!(f.options ?? []).includes(String(v))) return { answers, error: `Choose a valid "${f.label}"` };
        answers[f.id] = String(v);
        break;
      case 'MULTI_CHOICE': {
        const list = (Array.isArray(v) ? v : [v]).map(String);
        if (list.some((x) => !(f.options ?? []).includes(x))) return { answers, error: `Choose valid "${f.label}"` };
        answers[f.id] = list;
        break;
      }
      case 'DATE':
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return { answers, error: `"${f.label}" must be a date` };
        answers[f.id] = String(v);
        break;
      default:
        answers[f.id] = String(v).slice(0, 500);
    }
  }
  return { answers, error: null };
}

/** What still blocks completing a job (empty = can complete). */
export function missingProof(rules: JobProofRules, have: { photos: number; note: boolean; signature: boolean; otp: boolean; onSite: boolean | null }): string[] {
  const out: string[] = [];
  if (rules.photo === 'REQUIRED' && have.photos < Math.max(1, rules.minPhotos)) out.push(rules.minPhotos > 1 ? `${rules.minPhotos} photos` : 'a photo');
  if (rules.note === 'REQUIRED' && !have.note) out.push('a note');
  if (rules.signature === 'REQUIRED' && !have.signature) out.push("the customer's signature");
  if (rules.customerOtp === 'REQUIRED' && !have.otp) out.push("the customer's code");
  if (rules.mustBeOnSite && have.onSite === false) out.push('being at the job place');
  return out;
}

/** Straight-line distance in metres. */
export function jobDistanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
