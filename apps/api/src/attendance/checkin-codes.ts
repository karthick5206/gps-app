import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Signed short codes for Check In: the rotating office QR code and the face check result. Both are signed with the
 * server secret, so a phone can't make one up; neither holds anything secret.
 */
const secret = () => process.env.JWT_SECRET || 'veetrax-checkin';
const sign = (text: string) => createHmac('sha256', secret()).update(text).digest('base64url').slice(0, 22);
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The office QR code changes every 30 s; a code is accepted for 2 minutes (a photo of it soon stops working). */
export const QR_SLOT_MS = 30_000;
export const QR_VALID_SLOTS = 4;

export function qrCodeFor(companyId: string, branchId: string | null, now: number): { code: string; expiresAt: number } {
  const slot = Math.floor(now / QR_SLOT_MS);
  const body = `VTQR1.${companyId}.${branchId ?? '-'}.${slot.toString(36)}`;
  return { code: `${body}.${sign(body)}`, expiresAt: (slot + 1) * QR_SLOT_MS };
}

/** The branch of a valid, recent code of this company (null = any branch); undefined when it isn't valid. */
export function qrCheck(code: string, companyId: string, now: number): { branchId: string | null } | undefined {
  const parts = code.trim().split('.');
  if (parts.length !== 5 || parts[0] !== 'VTQR1' || parts[1] !== companyId) return undefined;
  const body = parts.slice(0, 4).join('.');
  if (!same(parts[4], sign(body))) return undefined;
  const slot = parseInt(parts[3], 36);
  const nowSlot = Math.floor(now / QR_SLOT_MS);
  if (!Number.isFinite(slot) || slot > nowSlot + 1 || slot <= nowSlot - QR_VALID_SLOTS) return undefined;
  return { branchId: parts[2] === '-' ? null : parts[2] };
}

/** The face check before a Check In: valid for 3 minutes, for this phone and person only. */
export interface FaceTicket {
  deviceId: string;
  objectId: string;
  score: number;
  ok: boolean;
  photoKey: string | null;
  exp: number;
}

export function faceTicketFor(t: Omit<FaceTicket, 'exp'>, now: number): string {
  const body = Buffer.from(JSON.stringify({ ...t, exp: now + 3 * 60_000 })).toString('base64url');
  return `${body}.${sign(`face:${body}`)}`;
}

export function faceTicketCheck(ticket: string | null | undefined, deviceId: string, objectId: string, now: number): FaceTicket | null {
  const [body, sig] = (ticket ?? '').split('.');
  if (!body || !sig || !same(sig, sign(`face:${body}`))) return null;
  try {
    const t = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as FaceTicket;
    return t.deviceId === deviceId && t.objectId === objectId && t.exp >= now ? t : null;
  } catch {
    return null;
  }
}
