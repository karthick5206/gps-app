import { UPI_ID_RE, upiLink } from '@veetracer/shared';

describe('UPI payment QR link', () => {
  it('builds a upi://pay link with amount, name and job number', () => {
    expect(upiLink('shop@okaxis', 'Kumar & Sons', 1450, 'JOB-0012')).toBe('upi://pay?pa=shop%40okaxis&pn=Kumar%20%26%20Sons&am=1450.00&cu=INR&tn=JOB-0012');
  });
  it('falls back to the UPI ID as the name', () => {
    expect(upiLink('a.b@ybl', null, 99.5, 'X')).toContain('pn=a.b%40ybl&am=99.50');
  });
  it('accepts real UPI IDs and rejects others', () => {
    for (const ok of ['shop@okaxis', '9876543210@ybl', 'kumar.traders-1@oksbi']) expect(UPI_ID_RE.test(ok)).toBe(true);
    for (const bad of ['shop', '@okaxis', 'shop@', 'sh op@okaxis', 'shop@ok1']) expect(UPI_ID_RE.test(bad)).toBe(false);
  });
});
