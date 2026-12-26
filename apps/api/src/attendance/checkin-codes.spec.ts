import { faceTicketCheck, faceTicketFor, qrCheck, qrCodeFor, QR_SLOT_MS } from './checkin-codes';

describe('check-in codes', () => {
  const company = '11111111-1111-1111-1111-111111111111';
  const now = 1_800_000_000_000;

  it('accepts a fresh QR code of the same company and gives its branch', () => {
    const { code } = qrCodeFor(company, 'b1', now);
    expect(qrCheck(code, company, now + 10_000)).toEqual({ branchId: 'b1' });
    expect(qrCheck(qrCodeFor(company, null, now).code, company, now)).toEqual({ branchId: null });
  });

  it('refuses an old, changed or other company QR code', () => {
    const { code } = qrCodeFor(company, null, now);
    expect(qrCheck(code, company, now + 5 * QR_SLOT_MS)).toBeUndefined();
    expect(qrCheck(code.replace('VTQR1.', 'VTQR1.').slice(0, -1) + 'x', company, now)).toBeUndefined();
    expect(qrCheck(code, '22222222-2222-2222-2222-222222222222', now)).toBeUndefined();
    expect(qrCheck('hello', company, now)).toBeUndefined();
  });

  it('face ticket only for the same phone and person, for 3 minutes', () => {
    const t = faceTicketFor({ deviceId: 'd', objectId: 'o', score: 0.7, ok: true, photoKey: null }, now);
    expect(faceTicketCheck(t, 'd', 'o', now + 60_000)?.ok).toBe(true);
    expect(faceTicketCheck(t, 'd', 'x', now)).toBeNull();
    expect(faceTicketCheck(t, 'd', 'o', now + 4 * 60_000)).toBeNull();
    expect(faceTicketCheck(t.slice(0, -2) + 'aa', 'd', 'o', now)).toBeNull();
  });
});
