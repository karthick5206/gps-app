import {
  DEFAULT_NOTIFY,
  DEFAULT_PROOF,
  JOB_CLOSED,
  JOB_FIELD_TYPES,
  JOB_NOTIFY_CHANNELS,
  JOB_NOTIFY_STEPS,
  JOB_PHONE_NEXT,
  JOB_STATUS_LABELS,
  PROOF_MODES,
  type JobFieldDef,
  type JobPlaceCheck,
  type JobNotifyRules,
  type JobProofRules,
  type JobStatus,
} from '@veetracer/shared';

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const mode = (v: unknown, d: (typeof PROOF_MODES)[number]) => ((PROOF_MODES as readonly string[]).includes(String(v)) ? (v as (typeof PROOF_MODES)[number]) : d);

/** Stored proof rules (JSON) → complete rules with defaults. */
export function proofOf(raw: unknown): JobProofRules {
  const o = obj(raw);
  // Old types only had mustBeOnSite: true → BLOCK, otherwise the new default (FLAG).
  const place: JobPlaceCheck = o.placeCheck === 'BLOCK' || o.placeCheck === 'FLAG' || o.placeCheck === 'OFF' ? o.placeCheck : o.mustBeOnSite === true ? 'BLOCK' : DEFAULT_PROOF.placeCheck;
  return {
    photo: mode(o.photo, DEFAULT_PROOF.photo),
    minPhotos: Math.min(10, Math.max(1, Number.isInteger(o.minPhotos) ? (o.minPhotos as number) : DEFAULT_PROOF.minPhotos)),
    note: mode(o.note, DEFAULT_PROOF.note),
    signature: mode(o.signature, DEFAULT_PROOF.signature),
    customerOtp: mode(o.customerOtp, DEFAULT_PROOF.customerOtp),
    mustBeOnSite: place === 'BLOCK',
    placeCheck: place,
  };
}

export function notifyOf(raw: unknown): JobNotifyRules {
  const o = obj(raw);
  const channels = Array.isArray(o.channels) ? o.channels.filter((c): c is JobNotifyRules['channels'][number] => (JOB_NOTIFY_CHANNELS as readonly string[]).includes(String(c))) : DEFAULT_NOTIFY.channels;
  const steps = Array.isArray(o.steps) ? o.steps.filter((c): c is JobNotifyRules['steps'][number] => (JOB_NOTIFY_STEPS as readonly string[]).includes(String(c))) : DEFAULT_NOTIFY.steps;
  return { channels: [...new Set(channels)], steps: [...new Set(steps)], trackingLink: o.trackingLink !== false };
}

export function fieldsOf(raw: unknown): JobFieldDef[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(obj)
    .filter((f) => typeof f.id === 'string' && typeof f.label === 'string' && (JOB_FIELD_TYPES as readonly string[]).includes(String(f.type)))
    .map((f) => ({
      id: f.id as string,
      label: f.label as string,
      type: f.type as JobFieldDef['type'],
      required: f.required === true,
      ...(Array.isArray(f.options) ? { options: f.options.map(String).filter((x) => x.trim()) } : {}),
    }));
}

/** Who may move a job from `from` to `to`. */
export function canMove(from: JobStatus, to: JobStatus, by: 'phone' | 'admin'): boolean {
  if (from === to) return false;
  if (JOB_CLOSED.includes(from)) return false;
  if (by === 'phone') return (JOB_PHONE_NEXT[from] ?? []).includes(to);
  // The admin may cancel any open job, close it either way, or put it back to assigned.
  if (to === 'CANCELLED' || to === 'COMPLETED' || to === 'FAILED') return true;
  if (to === 'ASSIGNED' || to === 'UNASSIGNED') return true;
  return (JOB_PHONE_NEXT[from] ?? []).includes(to);
}

/** Timestamp column set when a job reaches a status. */
export const STAMP: Partial<Record<JobStatus, 'acceptedAt' | 'startedAt' | 'arrivedAt' | 'workStartedAt' | 'completedAt'>> = {
  ACCEPTED: 'acceptedAt',
  ON_THE_WAY: 'startedAt',
  ARRIVED: 'arrivedAt',
  IN_PROGRESS: 'workStartedAt',
  COMPLETED: 'completedAt',
  FAILED: 'completedAt',
};

export const statusLabel = (s: string): string => JOB_STATUS_LABELS[s as JobStatus] ?? s;

/** Finished after the time window's end (or after the job's day when it has no window). */
export function isLate(job: { day: string; windowTo: number | null; completedAt: Date | null; status: string }, dayEndMs: number, windowEndMs: number | null, now: number): boolean {
  if (job.status === 'CANCELLED' || job.status === 'REJECTED' || job.status === 'PENDING_APPROVAL') return false;
  const limit = windowEndMs ?? dayEndMs;
  const at = job.completedAt?.getTime() ?? now;
  return at > limit;
}

/** Customer message text for a step (plain, short enough for SMS / Arattai). */
export function customerText(step: JobStatus, v: { company: string; staff: string; job: string; link: string | null; code?: string | null }): string {
  switch (step) {
    case 'ASSIGNED':
      return `${v.company}: your request ${v.job} is scheduled. ${v.staff} will attend.`;
    case 'ON_THE_WAY':
      return `${v.company}: ${v.staff} is on the way for ${v.job}.${v.link ? ` Track: ${v.link}` : ''}`;
    case 'ARRIVED':
      return `${v.company}: ${v.staff} has arrived for ${v.job}.`;
    case 'COMPLETED':
      return `${v.company}: ${v.job} is completed by ${v.staff}. Thank you.${v.link ? ` Rate us: ${v.link}` : ''}`;
    case 'FAILED':
      return `${v.company}: ${v.job} could not be completed today. We will contact you.`;
    default:
      return `${v.company}: ${v.job} – ${statusLabel(step)}.`;
  }
}
