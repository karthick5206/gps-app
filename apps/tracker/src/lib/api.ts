/**
 * Typed client for the tracker API (docs/mobile-tracker/API.md): activation and /me. Plain fetch.
 * Position uploads are done by the native engine (modules/veetrax-tracker), not from JS.
 */

import * as Tracker from '../../modules/veetrax-tracker';

/** The build's address: only seeds a phone that has none stored yet (installs keep theirs; servers can move it). */
export const BUILD_SERVER_URL = (process.env.EXPO_PUBLIC_SERVER_URL || 'https://app.veetrax.com').replace(/\/+$/, '');

/**
 * The address in use. The native engine owns it (it can move to a new server address the server names, app 1.5.0+);
 * JS follows: once at start (syncServerUrl) and with every status read (noteServerUrl).
 */
let serverUrl = BUILD_SERVER_URL;
let serverReady: Promise<void> | null = null;

export function currentServerUrl(): string {
  return serverUrl;
}

export function noteServerUrl(url: string | null | undefined): void {
  if (url && /^https?:\/\//.test(url)) serverUrl = url.replace(/\/+$/, '');
}

/** Reads (and on a fresh install seeds) the native address; every request waits for it. */
export function syncServerUrl(): Promise<void> {
  serverReady ??= Tracker.initServerUrl(BUILD_SERVER_URL).then(noteServerUrl, () => undefined);
  return serverReady;
}

/** Demo server ("Demo account" on the activation screen); live is BUILD_SERVER_URL. */
export const DEMO_SERVER_URL = (process.env.EXPO_PUBLIC_DEMO_SERVER_URL || 'https://gps.mintplus.co.in').replace(/\/+$/, '');

/** Switches between the live and demo server. Only offered before activation (the token belongs to one server). */
export async function setDemoServer(demo: boolean): Promise<void> {
  await syncServerUrl();
  noteServerUrl(await Tracker.setServerUrl(demo ? DEMO_SERVER_URL : BUILD_SERVER_URL));
}

export const apiBase = () => `${serverUrl}/api/tracker/v1`;

/** Image URL of a photo-note photo (send the Bearer token as a header). */
export function photoNotePhotoUrl(noteId: string, photoId: string, size: 'thumb' | 'full' = 'thumb'): string {
  return `${apiBase()}/photo-notes/${encodeURIComponent(noteId)}/photos/${encodeURIComponent(photoId)}?size=${size}`;
}

export interface TrackerConfig {
  intervalSec: number;
  stoppedIntervalSec: number;
  distanceM: number;
  maxAccuracyM: number;
  batchMax: number;
  /** Privacy hours from the server (0 = Sunday … 6; empty = all the time). The native engine skips fixes outside them. */
  workDays?: number[];
  workStartMin?: number;
  workEndMin?: number;
}

export const DEFAULT_CONFIG: TrackerConfig = { intervalSec: 10, stoppedIntervalSec: 60, distanceM: 10, maxAccuracyM: 100, batchMax: 100 };

/** sentTo: masked e-mail addresses the code went to (device admins + the device's activation e-mail). */
export interface ActivateRequestResponse { ok: true; mobile: string; smsSent: boolean; emailSent?: boolean; sentTo?: string[]; expiresInSec: number }
export interface MeResponse {
  uniqueId: string;
  objectName: string;
  companyName: string;
  config: TrackerConfig;
  /** "+91 98765 43210" */
  mobile?: string;
  email?: string | null;
  accountType?: 'BUSINESS' | 'INDIVIDUAL' | 'FAMILY' | null;
  trialEndsAt?: string | null;
  licenceEndsAt?: string | null;
  /** v1.18: the account's photo switches (absent from older servers = off). */
  photoFeatures?: PhotoFeatures;
  /** v1.35: company add-ons (visitLog, safeCheckin, …); absent from older servers = none. */
  features?: string[];
  /** v1.39: the update prompt (oldest supported / newest version, where to get it); absent from older servers. */
  app?: { minVersion: string | null; latestVersion: string | null; url: string };
}

export type VisitOutcome = 'MET' | 'NOT_AVAILABLE' | 'ORDER' | 'OTHER';
/** GET /visits (packages/shared field-work.ts PhoneVisitsDto). */
export interface PhoneVisits {
  enabled: boolean;
  day: string;
  visits: { startTime: string; endTime: string; durationMin: number; address: string | null; lat: number; lng: number; outcome: VisitOutcome | null; note: string | null }[];
}
/** Photo feature switches of the phone's account; canEdit: this phone is the owner of a personal / family account. */
export interface PhotoFeatures {
  personPhotos: boolean;
  photoNotes: boolean;
  canEdit: boolean;
  blockedBy?: 'NOT_ADMIN' | 'BUSINESS_ACCOUNT' | 'NOT_OWNER';
  accountType?: 'BUSINESS' | 'INDIVIDUAL' | 'FAMILY';
}
export interface VerifyResponse extends MeResponse { token: string }
/** Registered number: its e-mail / name (only when this phone activated it before), else a masked e-mail hint. */
export interface LookupResponse { registered: boolean; samePhone: boolean; email: string | null; name: string | null; emailHint: string | null }
/** v1.43 Today card worded by the server (see the shared TodayCardDto). */
export type CardText = { en: string; hi?: string; ta?: string };
export type TodayCardTone = 'GO' | 'AWAY' | 'WAIT' | 'OFF' | 'HOME' | 'FIELD' | 'LEAVE' | 'HOLIDAY';
export interface TodayCard {
  tone: TodayCardTone;
  icon: string;
  title: CardText;
  subtitle?: CardText | null;
  big: CardText;
  bigLabel: CardText;
  tag?: CardText | null;
  tagTone?: TodayCardTone;
  bar?: { kind: string; pct: number }[];
  events: { icon: string; tone?: 'GO' | 'AWAY' | 'WAIT'; title: CardText; sub?: CardText | null; at: string; time: string }[];
  moreEvents?: number;
}
/** Attendance of the person this phone tracks. */
export interface PhoneAttendance {
  enabled: boolean;
  /** v1.43: the card worded by the server (older servers send none). */
  card?: TodayCard | null;
  firstIn: string | null;
  state: 'INSIDE' | 'OUT' | 'NO_SIGNAL' | null;
  site: string | null;
  outings: { leftAt: string; returnedAt: string | null; minutes: number; site: string | null }[];
  selfieNeeded: boolean;
  selfieAt: string | null;
  /** What to record; older servers send nothing (a photo). */
  proof?: 'PHOTO' | 'VIDEO' | 'PHOTO_AND_VIDEO';
  videoNeeded?: boolean;
  videoAt?: string | null;
  shiftStartMin?: number;
  shiftEndMin?: number;
  /** Left the site for the day; older servers send nothing. */
  lastOut?: string | null;
  /** Minutes worked so far today; older servers send nothing. */
  workedMin?: number;
  /** Approved work from home today (the selfie is taken where the employee is); older servers send nothing. */
  wfh?: boolean;
  /** v1.42: confirm it's the employee (fingerprint / screen lock) before Check In / Out. */
  identityCheck?: 'NONE' | 'FINGERPRINT' | 'FACE' | 'BOTH';
  /** Approved leave today: the leave type's name, and the half for a half day. */
  leave?: string | null;
  leaveHalf?: 'FIRST' | 'SECOND' | null;
  /** v1.39: company holiday today (its name), on tour today, Check In / Check Out buttons. */
  holiday?: string | null;
  tour?: boolean;
  checkInButtons?: boolean;
  punchedIn?: boolean;
  lastPunchAt?: string | null;
  /** v1.42: what proves the work site (GPS / office Wi-Fi / QR), Check In elsewhere for approval, the face registration. */
  placeProof?: ('GPS' | 'WIFI' | 'QR')[];
  offsiteCheckIn?: 'BLOCK' | 'APPROVAL';
  /** The person's attendance mode (OFFICE / AUTO / AUTO_PRIVATE / FIELD). */
  mode?: 'OFFICE' | 'AUTO' | 'AUTO_PRIVATE' | 'FIELD';
  offsiteWaiting?: boolean;
  faceStatus?: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  /** Time before the shift / overtime not counted until the admin approves it: the app asks why. */
  earlyStart?: { from: string; to: string; minutes: number } | null;
  overtimeHeld?: { from: string; to: string; minutes: number } | null;
}

export interface PunchBody {
  kind: 'IN' | 'OUT';
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
  wifi?: string | null;
  qr?: string | null;
  offsiteNote?: string | null;
  faceTicket?: string | null;
}

/** One day of my month. The tap-a-day fields (firstIn … correctionWaiting) come from v1.45.0 servers; older ones leave them out. */
export interface PhoneMonthDay {
  day: string;
  status: 'PRESENT' | 'LATE' | 'NOT_ARRIVED' | 'ABSENT' | 'DAY_OFF' | 'UPCOMING';
  halfDay: boolean;
  workedMin: number;
  lateMin: number;
  leave?: string | null;
  leaveHalf?: 'FIRST' | 'SECOND' | null;
  wfh?: boolean;
  holiday?: string | null;
  tour?: boolean;
  firstIn?: string | null;
  lastOut?: string | null;
  site?: string | null;
  shift?: string | null;
  earlyMin?: number;
  permissionMin?: number;
  onDutyMin?: number;
  officialMin?: number;
  personalMin?: number;
  unexplainedMin?: number;
  corrected?: boolean;
  correctionWaiting?: boolean;
}

/** GET /attendance/month (packages/shared PhoneAttendanceMonthDto): the employee's own month; older servers: 404. */
export interface PhoneAttendanceMonth {
  enabled: boolean;
  month: string;
  days: PhoneMonthDay[];
  totals: { present: number; late: number; halfDay: number; absent: number; leave?: number; wfh?: number; holiday?: number };
}

/** Leave / work from home / permission (packages/shared attendance-requests.ts PhoneRequestsDto); older servers: 404. */
export type RequestKind = 'LEAVE' | 'WFH' | 'PERMISSION' | 'ON_DUTY' | 'TOUR' | 'CORRECTION';
export type RequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export interface PhoneRequest {
  id: string;
  kind: RequestKind;
  leaveTypeId: string | null;
  leaveTypeName: string | null;
  fromDay: string;
  toDay: string;
  half: 'FIRST' | 'SECOND' | null;
  fromMin: number | null;
  toMin: number | null;
  days: number;
  reason: string | null;
  status: RequestStatus;
  createdAt: string;
  byAdmin: boolean;
  decidedAt: string | null;
  decisionNote: string | null;
}
export interface PhoneLeaveType {
  id: string;
  name: string;
  code: string;
  daysPerYear: number | null;
  paid: boolean;
  halfDayAllowed: boolean;
  /** Days left this leave year; null = no limit. */
  left: number | null;
}
export interface PhoneRequests {
  enabled: boolean;
  today: string;
  leaveOn: boolean;
  wfhOn: boolean;
  permissionOn: boolean;
  permissionMaxMin: number;
  permissionMaxPerMonth: number;
  backDays: number;
  /** v1.39 (absent from older servers = off). */
  onDutyOn?: boolean;
  tourOn?: boolean;
  correctionOn?: boolean;
  correctionMaxPerMonth?: number;
  leaveTypes: PhoneLeaveType[];
  year: { from: string; to: string; label: string } | null;
  balances: { leaveTypeId: string; name: string; code: string; perYear: number | null; adjusted: number; used: number; pending: number; left: number | null }[];
  requests: PhoneRequest[];
}
export interface NewRequest {
  kind: RequestKind;
  leaveTypeId?: string | null;
  fromDay: string;
  toDay?: string | null;
  half?: 'FIRST' | 'SECOND' | null;
  fromMin?: number | null;
  toMin?: number | null;
  reason?: string | null;
}

/** GET /notices (packages/shared staff-notices.ts PhoneNoticeDto); older servers: 404. */
export interface PhoneNotice {
  id: string;
  title: string;
  body: string;
  important: boolean;
  startsAt: string;
  endsAt: string | null;
  seen: boolean;
  /** v1.46: staff must tap "I have read this"; acked = done. */
  mustRead?: boolean;
  acked?: boolean;
}

/** Location photo note (packages/shared/src/photo-notes.ts PhotoNoteDto; the fields this app shows). */
export type PhotoNoteCategory = 'BILL' | 'RECEIPT' | 'VISIT' | 'OTHER';
export const PHOTO_NOTE_CATEGORIES: readonly PhotoNoteCategory[] = ['BILL', 'RECEIPT', 'VISIT', 'OTHER'];
/** Categories that may carry an amount. */
export const PHOTO_NOTE_MONEY_CATEGORIES: readonly PhotoNoteCategory[] = ['BILL', 'RECEIPT'];
export const PHOTO_NOTE_MAX_PHOTOS = 5;
export const PHOTO_NOTE_NOTE_MAX = 1000;
export interface PhotoNote {
  id: string;
  takenAt: string;
  lat: number;
  lng: number;
  accuracyM: number | null;
  address: string | null;
  category: PhotoNoteCategory;
  note: string | null;
  amountMinor: number | null;
  currency: string | null;
  clientId: string | null;
  photos: { id: string; width: number; height: number }[];
  createdAt: string;
  canDelete?: boolean;
}
/** Text fields of the multipart create (photos go as `photos` file parts). */
export interface PhotoNoteUpload {
  clientId: string;
  takenAt: string;
  lat: number;
  lng: number;
  accuracyM: number | null;
  category: string;
  note: string | null;
  amountMinor: number | null;
  currency: string | null;
  photos: { uri: string; mimeType: string; name: string }[];
}

/** HTTP error from the server: status + message (+ code such as REVOKED / INVALID / INACTIVE). */
export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The request never got an HTTP response (offline, DNS, timeout). */
export interface PhotoState {
  objectId: string;
  /** ms of the last change; null = no photo. */
  photoVersion: number | null;
}

export class NetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NetworkError';
  }
}

const TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 90_000;

export async function request<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, token?: string): Promise<T> {
  // Lets the server keep this phone's app version current (shown in Devices → Tracker app).
  const headers: Record<string, string> = { Accept: 'application/json', 'X-App-Version': APP_VERSION };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  await syncServerUrl();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctrl.signal });
  } catch (e) {
    throw new NetworkError(e instanceof Error ? e.message : String(e));
  } finally {
    clearTimeout(timer);
  }
  return parseResponse<T>(res.ok, res.status, await res.text().catch(() => ''));
}

function parseResponse<T>(ok: boolean, status: number, text: string): T {
  let json: unknown = undefined;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    // non-JSON body (e.g. a proxy error page)
  }
  if (!ok) {
    const obj = (json ?? {}) as { message?: unknown; code?: unknown };
    const msg = typeof obj.message === 'string' ? obj.message : Array.isArray(obj.message) ? obj.message.join(', ') : `HTTP ${status}`;
    throw new ApiError(status, msg, typeof obj.code === 'string' ? obj.code : undefined);
  }
  return json as T;
}

/** Sends a photo by file uri. Expo's fetch refuses that in FormData ("Unsupported FormDataPart implementation"); XMLHttpRequest takes it. */
export async function uploadForm<T>(path: string, form: FormData, token: string): Promise<T> {
  await syncServerUrl();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${apiBase()}${path}`);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.timeout = UPLOAD_TIMEOUT_MS;
    xhr.onload = () => {
      try {
        resolve(parseResponse<T>(xhr.status >= 200 && xhr.status < 300, xhr.status, xhr.responseText));
      } catch (e) {
        reject(e);
      }
    };
    xhr.onerror = () => reject(new NetworkError('Could not send the photo. Check your internet connection.'));
    xhr.ontimeout = () => reject(new NetworkError('Sending the photo took too long. Try again.'));
    xhr.send(form);
  });
}

export const api = {
  requestCode: (mobile: string, email?: string, name?: string) => request<ActivateRequestResponse>('POST', '/activate/request', { mobile, email, name }),
  verify: (body: { mobile: string; code: string; deviceName: string; appVersion: string; platform: string; installId: string }) =>
    request<VerifyResponse>('POST', '/activate/verify', body),
  lookup: (mobile: string, installId: string) => request<LookupResponse>('POST', '/activate/lookup', { mobile, installId }),
  restore: (body: { installId: string; deviceName: string; appVersion: string; platform: string }) => request<VerifyResponse>('POST', '/activate/restore', body),
  me: (token: string) => request<MeResponse>('GET', '/me', undefined, token),
  attendance: (token: string) => request<PhoneAttendance>('GET', '/attendance', undefined, token),
  attendanceMonth: (token: string, month: string) => request<PhoneAttendanceMonth>('GET', `/attendance/month?month=${month}`, undefined, token),
  requests: (token: string) => request<PhoneRequests>('GET', '/attendance/requests', undefined, token),
  sendRequest: (token: string, body: NewRequest) => request<PhoneRequests>('POST', '/attendance/requests', body, token),
  cancelRequest: (token: string, id: string) => request<PhoneRequests>('POST', `/attendance/requests/${id}/cancel`, {}, token),
  /** Check In / Check Out button (only when the company has them on). */
  punch: (token: string, body: PunchBody) => request<PhoneAttendance>('POST', '/attendance/punch', body, token),
  holidays: (token: string) => request<{ holidays: { day: string; name: string }[] }>('GET', '/attendance/holidays', undefined, token),
  /** One-time link to the month as a PDF: open it in the browser. */
  monthPdfUrl: async (token: string, month: string) => {
    const r = await request<{ path: string }>('GET', `/attendance/month/pdf-link?month=${month}`, undefined, token);
    return `${serverUrl}${r.path}`;
  },
  notices: (token: string) => request<{ notices: PhoneNotice[] }>('GET', '/notices', undefined, token),
  noticeAck: (token: string, id: string) => request<{ ok: true }>('POST', `/notices/${encodeURIComponent(id)}/ack`, {}, token),
  noticeSeen: (token: string, id: string) => request<{ ok: true }>('POST', `/notices/${encodeURIComponent(id)}/seen`, {}, token),
  visits: (token: string) => request<PhoneVisits>('GET', '/visits', undefined, token),
  saveVisit: (token: string, body: { startTime: string; outcome: VisitOutcome; note?: string }) => request<PhoneVisits>('PUT', '/visits', body, token),
  safeCheckin: (token: string, kind: 'SAFE' | 'HOME') => request<{ ok: true }>('POST', '/checkin', { kind }, token),
  answerOuting: (token: string, body: { leftAt: string; kind: 'OFFICIAL' | 'PERSONAL'; note?: string }) => request<PhoneAttendance>('PUT', '/attendance/outing', body, token),
  sendSelfie: (token: string, photo: { uri: string; mimeType?: string | null }) => {
    const type = photo.mimeType || 'image/jpeg';
    const form = new FormData();
    form.append('file', { uri: photo.uri, type, name: `selfie.${type.split('/')[1] ?? 'jpg'}` } as unknown as Blob);
    return uploadForm<PhoneAttendance>('/attendance/selfie', form, token);
  },
  sendVideo: (token: string, video: { uri: string }) => {
    const form = new FormData();
    form.append('file', { uri: video.uri, type: 'video/mp4', name: 'checkin.mp4' } as unknown as Blob);
    return uploadForm<PhoneAttendance>('/attendance/video', form, token);
  },
  /** Profile photo of the person this phone tracks (404 when the phone is not linked to a person). */
  photoState: (token: string) => request<PhotoState>('GET', '/photo/state', undefined, token),
  sendPhoto: (token: string, photo: { uri: string; mimeType?: string | null }) => {
    const type = photo.mimeType || 'image/jpeg';
    const form = new FormData();
    form.append('file', { uri: photo.uri, type, name: `photo.${type.split('/')[1] ?? 'jpg'}` } as unknown as Blob);
    return uploadForm<PhotoState>('/photo', form, token);
  },
  removePhoto: (token: string) => request<PhotoState>('DELETE', '/photo', undefined, token),
  /** Image source for <Image>: the photo with the phone's token (no public URL exists). */
  photoSource: (token: string, version: number) => ({ uri: `${apiBase()}/photo?size=full&v=${version}`, headers: { Authorization: `Bearer ${token}` } }),
  /** Location photo note (multipart; idempotent by clientId: a resend returns the note already saved). */
  sendPhotoNote: (token: string, n: PhotoNoteUpload) => {
    const form = new FormData();
    for (const p of n.photos) form.append('photos', { uri: p.uri, type: p.mimeType, name: p.name } as unknown as Blob);
    form.append('clientId', n.clientId);
    form.append('takenAt', n.takenAt);
    form.append('lat', String(n.lat));
    form.append('lng', String(n.lng));
    if (n.accuracyM !== null) form.append('accuracyM', String(Math.round(n.accuracyM)));
    form.append('category', n.category);
    if (n.note) form.append('note', n.note);
    if (n.amountMinor !== null) form.append('amountMinor', String(n.amountMinor));
    if (n.currency) form.append('currency', n.currency);
    return uploadForm<PhotoNote>('/photo-notes', form, token);
  },
  /** This phone's person's recent photo notes (taken in this app). */
  photoNotes: (token: string, limit = 30) => request<{ items: PhotoNote[] }>('GET', `/photo-notes?limit=${limit}`, undefined, token),
  deletePhotoNote: (token: string, id: string) => request<{ ok: true }>('DELETE', `/photo-notes/${encodeURIComponent(id)}`, undefined, token),
  /** Photo feature switches; only the owner of a personal / family account may change them (403 otherwise). */
  photoFeatures: (token: string) => request<PhotoFeatures>('GET', '/photo-features', undefined, token),
  setPhotoFeatures: (token: string, change: Partial<Pick<PhotoFeatures, 'personPhotos' | 'photoNotes'>>) => request<PhotoFeatures>('PUT', '/photo-features', change, token),
  signOut: (token: string) => request<{ ok: true }>('POST', '/signout', undefined, token),
  /** Delete account (App Store 5.1.1(v)): the phone's own account, or only this phone and its history in a company / shared account. */
  deleteAccount: (token: string) => request<{ ok: true; scope: 'account' | 'phone' }>('POST', '/account/delete', { confirm: 'DELETE' }, token),
  diagnostics: (body: { appVersion: string; platform: string; device: string; nativeCrash: string | null; jsCrash: string | null }) =>
    request<{ ok: true }>('POST', '/diagnostics', body),
};
import { APP_VERSION } from './device';

