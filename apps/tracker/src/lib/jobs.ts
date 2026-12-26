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
  proof: { photo: ProofMode; minPhotos: number; note: ProofMode; signature: ProofMode; customerOtp: ProofMode; mustBeOnSite: boolean };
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
  type: JobType;
  photos: JobPhoto[];
}

export interface PhoneJobs {
  enabled: boolean;
  staffCanCreate: boolean;
  staffCanReject: boolean;
  day: string;
  jobs: Job[];
  types: JobType[];
  customers: { id: string; name: string; address: string | null; lat: number | null; lng: number | null; mobile: string | null }[];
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
  list: (token: string) => request<PhoneJobs>('GET', P, undefined, token),
  create: (token: string, b: NewJob) => request<PhoneJobs>('POST', P, b, token),
  status: (token: string, id: string, b: { status: JobStatus; note?: string | null; lat?: number | null; lng?: number | null; answers?: Record<string, unknown>; at?: string }) => request<Job>('POST', `${P}/${id}/status`, b, token),
  save: (token: string, id: string, b: { note?: string | null; answers?: Record<string, unknown> }) => request<Job>('POST', `${P}/${id}/save`, b, token),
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

// ───────────── steps saved on the phone without signal ─────────────

/** Steps that can wait for signal: everything but finishing a job (that needs its proof checked by the server). */
export const QUEUEABLE: JobStatus[] = ['ACCEPTED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'];
type QueuedStep = { jobId: string; kind: 'status' | 'save'; body: Record<string, unknown>; at: string };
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
};
