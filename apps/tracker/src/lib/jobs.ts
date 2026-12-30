import { File, Paths } from 'expo-file-system';
import * as Location from 'expo-location';
import { ApiError, apiBase, NetworkError, request, uploadForm } from './api';

/** Field jobs on the phone (company add-on `fieldJobs`). Types mirror packages/shared/src/field-jobs.ts. */

export type JobStatus = 'PENDING_APPROVAL' | 'UNASSIGNED' | 'ASSIGNED' | 'ACCEPTED' | 'ON_THE_WAY' | 'ARRIVED' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'REJECTED';
export type ProofMode = 'OFF' | 'OPTIONAL' | 'REQUIRED';
export type JobFieldType = 'TEXT' | 'NUMBER' | 'YES_NO' | 'CHOICE' | 'MULTI_CHOICE' | 'DATE' | 'AMOUNT';

export interface JobField {
  id: string;
  label: string;
  type: JobFieldType;
  required: boolean;
  options?: string[];
}

export interface JobType {
  id: string;
  name: string;
  color: string;
  durationMin: number;
  proof: { photo: ProofMode; minPhotos: number; note: ProofMode; signature: ProofMode; customerOtp: ProofMode; mustBeOnSite: boolean; placeCheck?: 'BLOCK' | 'FLAG' | 'OFF' };
  fields: JobField[];
  isActive: boolean;
}

export interface JobPhoto {
  id: string;
  kind: 'PHOTO' | 'SIGNATURE';
  takenAt: string;
}

export interface Job {
  id: string;
  number: string;
  typeName: string;
  typeColor: string;
  title: string;
  description: string | null;
  status: JobStatus;
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  customerName: string | null;
  contactName: string | null;
  contactMobile: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  radiusM: number;
  day: string;
  windowFrom: number | null;
  windowTo: number | null;
  closeReason: string | null;
  note: string | null;
  answers: Record<string, unknown>;
  photoCount: number;
  hasSignature: boolean;
  otpVerified: boolean;
  late: boolean;
  /** Rupees received on the visit. */
  collected: number | null;
  /** Sent by the server for every job (used by the history screen). */
  startedAt?: string | null;
  arrivedAt?: string | null;
  completedAt?: string | null;
  onSiteMin?: number | null;
  travelKm?: number | null;
  rating?: number | null;
  collectMethod: CollectMethod | null;
  collectRef: string | null;
  orderItems: OrderItem[];
  type: JobType;
  photos: JobPhoto[];
}

export type CollectMethod = 'CASH' | 'UPI' | 'CHEQUE' | 'CARD' | 'OTHER';
export const COLLECT_METHODS: CollectMethod[] = ['CASH', 'UPI', 'CHEQUE', 'CARD', 'OTHER'];
export interface OrderItem {
  name: string;
  qty: number;
  rate: number;
}

export interface PhoneJobs {
  enabled: boolean;
  staffCanCreate: boolean;
  staffCanReject: boolean;
  /** v1.46: ready-made "could not complete" reasons. */
  failReasons?: string[];
  day: string;
  jobs: Job[];
  types: JobType[];
  customers: { id: string; name: string; address: string | null; lat: number | null; lng: number | null; mobile: string | null }[];
  /** Today's open jobs with a pin, in the shortest driving order from where the phone is. */
  /** fixed = the office set the order (Plan a route). */
  route?: { ids: string[]; km: number; fixed?: boolean } | null;
  /** Company UPI ID for the payment QR (server v1.47). */
  upi?: { id: string; name: string | null } | null;
}

export type ExpenseCategory = 'FOOD' | 'FUEL' | 'TRAVEL' | 'PARKING_TOLL' | 'STAY' | 'PHONE' | 'MATERIAL' | 'OTHER';
export const EXPENSE_CATEGORIES: ExpenseCategory[] = ['FOOD', 'FUEL', 'TRAVEL', 'PARKING_TOLL', 'STAY', 'PHONE', 'MATERIAL', 'OTHER'];
export type ExpenseStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAID';
export interface Expense {
  id: string;
  day: string;
  category: ExpenseCategory;
  amount: number;
  note: string | null;
  jobId: string | null;
  jobNumber: string | null;
  hasPhoto: boolean;
  status: ExpenseStatus;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
  /** v1.44: approval and payment (older servers: absent). */
  approvedAt?: string | null;
  paidAt?: string | null;
  payMethod?: 'CASH' | 'UPI' | 'BANK' | null;
  payRef?: string | null;
}
export interface PhoneExpenses {
  enabled: boolean;
  month: string;
  claims: Expense[];
  totals: { pending: number; approved: number; paid: number; rejected: number };
}
export interface ExpenseHistory {
  enabled: boolean;
  months: { month: string; count: number; claimed: number; paid: number; pending: number }[];
  yearClaimed: number;
  pending: number;
}
export interface JobHistory {
  enabled: boolean;
  month: string;
  customer: string | null;
  jobs: Job[];
  totals: { done: number; notDone: number; collected: number; onTimePct: number | null; avgOnSiteMin: number | null };
}
export interface NewExpense {
  day: string;
  category: ExpenseCategory;
  amount: number;
  note: string | null;
  jobId: string | null;
  photo: { uri: string; type: string } | null;
  lat: number | null;
  lng: number | null;
}

export interface NewJob {
  typeId: string;
  title: string;
  customerId?: string | null;
  contactName?: string | null;
  contactMobile?: string | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  note?: string | null;
}

const P = '/jobs';
export const jobsApi = {
  list: (token: string, at?: { lat: number; lng: number } | null) => request<PhoneJobs>('GET', at ? `${P}?lat=${at.lat}&lng=${at.lng}` : P, undefined, token),
  create: (token: string, b: NewJob) => request<PhoneJobs>('POST', P, b, token),
  /** v1.45: past jobs for a month, or one customer's last 12 months. */
  upiQr: (token: string, id: string, amount: number) => request<{ svg: string; link: string; upiId: string; name: string | null }>('GET', `${P}/${id}/upi-qr?amount=${amount}`, undefined, token),
  history: (token: string, month: string, customer?: string) => request<JobHistory>('GET', `${P}/history?month=${month}${customer ? `&customer=${encodeURIComponent(customer)}` : ''}`, undefined, token),
  status: (token: string, id: string, b: { status: JobStatus; note?: string | null; lat?: number | null; lng?: number | null; answers?: Record<string, unknown>; at?: string; retryDay?: string }) => request<Job>('POST', `${P}/${id}/status`, b, token),
  save: (token: string, id: string, b: { note?: string | null; answers?: Record<string, unknown>; collected?: number | null; collectMethod?: CollectMethod | null; collectRef?: string | null; orderItems?: OrderItem[] }) => request<Job>('POST', `${P}/${id}/save`, b, token),
  photo: (token: string, id: string, file: { uri: string; type: string; name: string }, kind: 'PHOTO' | 'SIGNATURE', pos: { lat: number; lng: number } | null) => {
    const form = new FormData();
    form.append('file', file as unknown as Blob);
    const q = `kind=${kind}${pos ? `&lat=${pos.lat}&lng=${pos.lng}` : ''}`;
    return uploadForm<Job>(`${P}/${id}/photos?${q}`, form, token);
  },
  removePhoto: (token: string, id: string, photoId: string) => request<Job>('DELETE', `${P}/${id}/photos/${photoId}`, undefined, token),
  photoSource: (token: string, id: string, photoId: string) => ({ uri: `${apiBase()}${P}/${id}/photos/${photoId}?size=thumb`, headers: { Authorization: `Bearer ${token}` } }),
  sendOtp: (token: string, id: string) => request<{ sent: boolean; to: string | null; expiresAt: string }>('POST', `${P}/${id}/otp`, {}, token),
  verifyOtp: (token: string, id: string, code: string) => request<Job>('POST', `${P}/${id}/otp/verify`, { code }, token),
};

const X = '/expenses';
export const expensesApi = {
  list: (token: string, month: string) => request<PhoneExpenses>('GET', `${X}?month=${month}`, undefined, token),
  create: (token: string, e: NewExpense) => {
    const form = new FormData();
    form.append('day', e.day);
    form.append('category', e.category);
    form.append('amount', String(e.amount));
    if (e.note) form.append('note', e.note);
    if (e.jobId) form.append('jobId', e.jobId);
    if (e.lat !== null && e.lng !== null) {
      form.append('lat', String(e.lat));
      form.append('lng', String(e.lng));
    }
    if (e.photo) form.append('file', { uri: e.photo.uri, type: e.photo.type, name: 'bill.jpg' } as unknown as Blob);
    return uploadForm<PhoneExpenses>(X, form, token);
  },
  remove: (token: string, id: string) => request<PhoneExpenses>('DELETE', `${X}/${id}`, undefined, token),
  /** v1.45: last 12 months (older servers: 404, the History button stays hidden). */
  history: (token: string) => request<ExpenseHistory>('GET', `${X}/history`, undefined, token),
  photoSource: (token: string, id: string) => ({ uri: `${apiBase()}${X}/${id}/photo`, headers: { Authorization: `Bearer ${token}` } }),
};

// ───────────── steps saved on the phone without signal ─────────────

/** Steps that can wait for signal: everything but finishing a job (that needs its proof checked by the server). */
export const QUEUEABLE: JobStatus[] = ['ACCEPTED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'];
type QueuedStep = { jobId: string; kind: 'status' | 'save' | 'photo'; body: Record<string, unknown>; at: string };
const queueFile = () => new File(Paths.document, 'job-steps-queue.json');

async function readQueue(): Promise<QueuedStep[]> {
  try {
    const f = queueFile();
    return f.exists ? (JSON.parse(await f.text()) as QueuedStep[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(q: QueuedStep[]): void {
  const f = queueFile();
  if (!q.length) {
    if (f.exists) f.delete();
    return;
  }
  if (!f.exists) f.create({ overwrite: true });
  f.write(JSON.stringify(q));
}

export async function queueStep(step: Omit<QueuedStep, 'at'>): Promise<void> {
  const q = await readQueue();
  q.push({ ...step, at: new Date().toISOString() });
  writeQueue(q.slice(-200));
}

export async function queuedSteps(): Promise<number> {
  return (await readQueue()).length;
}

/** Sends saved steps in order; stops at the first network error. A step the server refuses is dropped (and counted). */
export async function flushSteps(token: string): Promise<{ sent: number; refused: number; left: number }> {
  const q = await readQueue();
  let sent = 0;
  let refused = 0;
  while (q.length) {
    const s = q[0];
    try {
      if (s.kind === 'status') await jobsApi.status(token, s.jobId, { ...(s.body as { status: JobStatus }), at: s.at });
      else if (s.kind === 'photo') await sendQueuedPhoto(token, s);
      else await jobsApi.save(token, s.jobId, s.body);
      sent++;
    } catch (e) {
      if (e instanceof NetworkError) break;
      if (!(e instanceof ApiError)) break;
      refused++;
    }
    q.shift();
    writeQueue(q);
  }
  return { sent, refused, left: q.length };
}

/** Keeps a photo taken without signal: copies it next to the queue so the camera cache can't lose it. */
export async function queuePhoto(jobId: string, uri: string, pos: { lat: number; lng: number } | null): Promise<void> {
  const src = new File(uri);
  const keep = new File(Paths.document, `job-photo-${jobId}-${Date.now()}.jpg`);
  src.copy(keep);
  await queueStep({ jobId, kind: 'photo', body: { uri: keep.uri, lat: pos?.lat ?? null, lng: pos?.lng ?? null } });
}

async function sendQueuedPhoto(token: string, s: QueuedStep): Promise<void> {
  const b = s.body as { uri: string; lat: number | null; lng: number | null };
  const f = new File(b.uri);
  if (!f.exists) return;
  await jobsApi.photo(token, s.jobId, { uri: b.uri, type: 'image/jpeg', name: 'job.jpg' }, 'PHOTO', b.lat !== null && b.lng !== null ? { lat: b.lat, lng: b.lng } : null);
  try {
    f.delete();
  } catch {
    /* left for the OS */
  }
}

/** Photos of one job still waiting for signal. */
export async function queuedPhotos(jobId: string): Promise<number> {
  return (await readQueue()).filter((s) => s.kind === 'photo' && s.jobId === jobId).length;
}

/** Best-effort position for a status change or photo (last fix if fresh, else a quick new one). */
export async function herePosition(): Promise<{ lat: number; lng: number } | null> {
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (!perm.granted) return null;
    const last = await Location.getLastKnownPositionAsync({ maxAge: 120_000, requiredAccuracy: 100 });
    const pos = last ?? (await Promise.race([Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), new Promise<null>((r) => setTimeout(() => r(null), 8_000))]));
    return pos ? { lat: pos.coords.latitude, lng: pos.coords.longitude } : null;
  } catch {
    return null;
  }
}

export const CLOSED: JobStatus[] = ['COMPLETED', 'FAILED', 'CANCELLED', 'REJECTED'];

let cache: PhoneJobs | null = null;
/** The last list, so the job screen opens instantly. */
export const jobsCache = {
  get: () => cache,
  set: (v: PhoneJobs) => {
    cache = v;
  },
  /** Puts one changed job back into the list. */
  put: (j: Job) => {
    if (cache) cache = { ...cache, jobs: cache.jobs.map((x) => (x.id === j.id ? j : x)) };
  },
};

export const statusTone = (s: JobStatus): 'success' | 'danger' | 'idle' | 'warn' | 'primary' => (s === 'COMPLETED' ? 'success' : s === 'FAILED' ? 'danger' : CLOSED.includes(s) ? 'idle' : s === 'PENDING_APPROVAL' ? 'warn' : 'primary');

/** The big button for each status. */
export const NEXT_STEP: Partial<Record<JobStatus, JobStatus>> = { ASSIGNED: 'ACCEPTED', ACCEPTED: 'ON_THE_WAY', ON_THE_WAY: 'ARRIVED', ARRIVED: 'IN_PROGRESS', IN_PROGRESS: 'COMPLETED' };

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const windowText = (j: Pick<Job, 'windowFrom' | 'windowTo'>) => (j.windowFrom === null && j.windowTo === null ? JS.anyTime : `${j.windowFrom === null ? '—' : hhmm(j.windowFrom)}–${j.windowTo === null ? '—' : hhmm(j.windowTo)}`);

/**
 * Job screen text. English only for now: the Hindi / Tamil Tracker languages are still local-test only and need a
 * fluent review, so these follow when that review happens.
 */
export const JS = {
  showUpiQr: 'Show UPI QR to the customer',
  upiQrTitle: (amount: string) => `Scan to pay ${amount}`,
  upiQrHint: 'The customer scans this with any UPI app (GPay, PhonePe, Paytm). Then type the UTR / reference number from their screen.',
  upiPaidTo: (name: string, id: string) => `Paid to ${name} · ${id}`,
  close: 'Close',
  navigateWith: 'Navigate with',
  navigateGoogle: 'Google Maps',
  navigateOther: 'Other map app (Organic Maps, OsmAnd …)',
  officeOrder: (n: number, km: number) => `Route set by the office: ${n} visit${n === 1 ? '' : 's'} · about ${km} km`,
  savedOffline: 'No signal. Saved on the phone; it will be sent when you are online.',
  waitingToSend: (n: number) => `${n} step${n === 1 ? '' : 's'} saved on the phone, waiting for signal`,
  tab: 'Jobs',
  title: 'My jobs',
  today: 'Today',
  anyTime: 'Any time',
  none: 'No jobs for today.',
  noneHint: 'Jobs your office gives you show here. Pull down to refresh.',
  off: 'Field jobs are not turned on for your company.',
  newJob: 'New job',
  failNoteHint: 'Tap a reason, or type what happened. Add more detail after the reason if needed.',
  retryAsk: 'Does the customer want us to come back?',
  retryNone: 'No / not sure',
  retryTomorrow: 'Tomorrow',
  retryIn2: 'In 2 days',
  retryNextWeek: 'Next week',
  history: 'History',
  historyTitle: 'My past jobs',
  byDate: 'By date',
  byCustomer: 'By customer',
  customerSearch: 'Customer name',
  find: 'Find',
  histDone: 'Jobs done',
  histOnTime: 'On time',
  histOnSite: 'Avg. on site',
  histCollected: 'Collected',
  histNotDone: (n: number) => `${n} job${n === 1 ? '' : 's'} not done or cancelled`,
  histNoneMonth: 'No finished jobs this month.',
  histNoneCustomer: 'No jobs for this customer in the last 12 months.',
  historyOffline: 'No internet. History needs a connection.',
  tlStarted: 'Started travelling',
  tlReached: 'Reached',
  tlCompleted: 'Completed',
  tlBooked: 'Booked time',
  tlTravel: 'Travelled',
  tlPhotos: 'Photos',
  tlSignature: 'Customer signature',
  tlRating: 'Customer rating',
  newJobTitle: 'Add a job',
  newJobHint: 'For a walk-in visit. Your office approves it.',
  status: {
    PENDING_APPROVAL: 'Waiting for approval',
    UNASSIGNED: 'Not assigned',
    ASSIGNED: 'New',
    ACCEPTED: 'Accepted',
    ON_THE_WAY: 'On the way',
    ARRIVED: 'Arrived',
    IN_PROGRESS: 'Working',
    COMPLETED: 'Completed',
    FAILED: 'Could not complete',
    CANCELLED: 'Cancelled',
    REJECTED: 'Handed back',
  } as Record<JobStatus, string>,
  step: { ACCEPTED: 'Accept job', ON_THE_WAY: 'Start travel', ARRIVED: "I've arrived", IN_PROGRESS: 'Start work', COMPLETED: 'Complete job' } as Partial<Record<JobStatus, string>>,
  navigate: 'Navigate',
  call: 'Call',
  handBack: 'Hand back',
  handBackAsk: 'Why are you handing this job back?',
  fail: 'Could not complete',
  failAsk: 'Why could the job not be completed?',
  reasonNeeded: 'Write a reason.',
  send: 'Send',
  cancel: 'Cancel',
  details: 'Details',
  customer: 'Customer',
  address: 'Address',
  proof: 'Proof of work',
  photos: (n: number, min: number) => (min > 0 ? `Photos (${n} of at least ${min})` : `Photos (${n})`),
  addPhoto: 'Take photo',
  signature: 'Customer signature',
  signHere: 'Ask the customer to sign here',
  clear: 'Clear',
  saveSignature: 'Save signature',
  signed: 'Signed',
  customerCode: 'Customer code',
  sendCode: 'Send code to customer',
  codeSent: (to: string | null) => (to ? `Code sent to ${to}. Ask the customer for it.` : 'Code sent. Ask the customer for it.'),
  codePlaceholder: '6-digit code',
  verify: 'Check code',
  verified: 'Customer code checked',
  required: 'Required',
  optional: 'Optional',
  form: 'Form',
  note: 'Note',
  notePlaceholder: 'What was done, parts used, anything the office should know',
  save: 'Save',
  saved: 'Saved',
  yes: 'Yes',
  no: 'No',
  jobType: 'Job type',
  jobTitle: 'What is the job?',
  customerName: 'Customer name',
  mobile: 'Customer mobile',
  here: 'Your current location is used as the job place.',
  create: 'Send for approval',
  late: 'Late',
  closed: 'This job is closed.',
  reason: (r: string) => `Reason: ${r}`,
  error: 'Something went wrong. Try again.',
  photoSavedOffline: 'No signal. The photo is kept on the phone and sent when you are online.',
  photosWaiting: (n: number) => `${n} photo${n === 1 ? '' : 's'} waiting for signal`,
  bestOrder: (n: number, km: number) => `Best order for ${n} visit${n === 1 ? '' : 's'} · about ${km} km`,
  navigateNext: (t: string) => `Navigate to next: ${t}`,
  money: 'Payment and order',
  moneyHint: 'Only if you took money or an order on this visit.',
  addMoney: 'Add payment or order',
  collected: 'Amount received (₹)',
  method: 'Paid by',
  methods: { CASH: 'Cash', UPI: 'UPI', CHEQUE: 'Cheque', CARD: 'Card', OTHER: 'Other' } as Record<CollectMethod, string>,
  ref: 'Reference (UPI id, cheque no.)',
  order: 'Order',
  item: 'Item',
  qty: 'Qty',
  rate: 'Rate ₹',
  addItem: 'Add item',
  orderTotal: (v: string) => `Order total ${v}`,
  expenses: 'My expenses',
  expensesHint: 'Claim money you spent for work. Your office approves it.',
  newClaim: 'New claim',
  forWhat: 'What was it for?',
  categories: { FOOD: 'Food', FUEL: 'Fuel', TRAVEL: 'Travel / fare', PARKING_TOLL: 'Parking / toll', STAY: 'Stay', PHONE: 'Phone / data', MATERIAL: 'Material / parts', OTHER: 'Other' } as Record<ExpenseCategory, string>,
  amount: 'Amount (₹)',
  when: 'Date',
  todayLabel: 'Today',
  yesterday: 'Yesterday',
  billPhoto: 'Bill photo',
  takeBill: 'Take bill photo',
  retake: 'Retake',
  forJob: 'For a job (optional)',
  noJob: 'No job',
  sendClaim: 'Send claim',
  claimSent: 'Claim sent to your office.',
  removeClaim: 'Remove this claim?',
  remove: 'Remove',
  noClaims: 'No claims this month.',
  claimStatus: { PENDING: 'Waiting', APPROVED: 'Approved', REJECTED: 'Rejected', PAID: 'Paid' } as Record<ExpenseStatus, string>,
  totals: (t: { pending: number; approved: number; paid: number }, inr: (n: number) => string) => `Waiting ${inr(t.pending)} · Approved ${inr(t.approved)} · Paid ${inr(t.paid)}`,
  monthClaimed: 'Claimed this month',
  tileWaiting: 'Waiting',
  tileToPay: 'Approved, to be paid',
  tilePaid: 'Paid to you',
  historyButton: 'History by month',
  expenseHistoryTitle: 'Expense history',
  backToMonth: 'Back to this month',
  yearClaimed: 'Claimed this year (Apr–Mar)',
  stillPending: 'Still to be paid',
  historyRow: (n: number, paid: string, pending: string) => `${n} claim${n === 1 ? '' : 's'} · ${paid} paid${pending ? ` · ${pending} pending` : ''}`,
  noHistory: 'No claims in the last 12 months.',
  sumPaid: (a: string) => `✓ ${a} paid`,
  sumApproved: (a: string) => `${a} approved, to be paid`,
  sumWaiting: (a: string) => `⏳ ${a} waiting`,
  stepSent: 'Sent',
  stepWaiting: 'Waiting for office',
  stepApproved: (d: string) => (d ? `Approved ${d}` : 'Approved'),
  stepToPay: 'To be paid',
  stepPaid: (d: string, how: string) => ['Paid', d, how].filter(Boolean).join(' · '),
  stepRejected: (why: string | null) => (why ? `Rejected: “${why}”` : 'Rejected'),
  payMethods: { CASH: 'Cash', UPI: 'UPI', BANK: 'Bank' } as Record<'CASH' | 'UPI' | 'BANK', string>,
  amountNeeded: 'Enter the amount.',
  offlineClaim: 'No signal. Send the claim when you are online.',
};

export const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
