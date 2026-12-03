import { generalInvoiceTotals, GeneralInvoiceInput, recurringDate } from '@veetracer/shared';
import { normaliseGeneral } from './general-invoices.service';
import { nextDate, periodInvoice } from './recurring-invoices.service';

const base = (over: Partial<GeneralInvoiceInput> = {}): GeneralInvoiceInput => ({
  companyId: null,
  buyer: { name: 'Glens Innovation Labs Private Limited', address: '6/1 Murugesan Street\nArumbakkam', city: 'Chennai', stateCode: '33', pin: '600106', gstin: '33AAGCG8023N1ZF', email: 'accounts@example.com' },
  lines: [{ description: 'Monthly support', hsnSac: '998313', quantity: 1, unit: 'Nos', ratePaise: 299_900 }],
  gstRatePct: 18,
  ratesIncludeGst: false,
  issuedOn: '2026-12-01',
  paymentMode: 'DUE',
  paymentReference: '',
  paidOn: '',
  dueOn: '2026-12-08',
  notes: '',
  sendEmail: false,
  ...over,
});

describe('generalInvoiceTotals', () => {
  it('adds GST on rates without GST (same state: CGST + SGST)', () => {
    const t = generalInvoiceTotals([{ quantity: 1, ratePaise: 299_900 }], 18, false, '33', '33');
    expect(t.kind).toBe('CGST_SGST');
    expect(t.taxablePaise).toBe(299_900);
    expect(t.cgstPaise + t.sgstPaise).toBe(53_982);
    expect(t.cgstPaise).toBe(26_991);
    expect(t.totalPaise).toBe(353_882); // ₹3,538.82
  });

  it('odd paisa of GST goes to CGST', () => {
    const t = generalInvoiceTotals([{ quantity: 1, ratePaise: 1_005 }], 18, false, '33', '33');
    expect(t.cgstPaise + t.sgstPaise).toBe(181);
    expect(t.cgstPaise).toBe(91);
  });

  it('other state: IGST', () => {
    const t = generalInvoiceTotals([{ quantity: 2, ratePaise: 100_000 }], 18, false, '33', '29');
    expect(t.kind).toBe('IGST');
    expect(t.igstPaise).toBe(36_000);
    expect(t.totalPaise).toBe(236_000);
  });

  it('rates with GST keep the entered total', () => {
    const t = generalInvoiceTotals([{ quantity: 3, ratePaise: 118_000 }], 18, true, '33', '33');
    expect(t.totalPaise).toBe(354_000);
    expect(t.taxablePaise + t.cgstPaise + t.sgstPaise).toBe(354_000);
  });

  it('fractional quantities round to the paisa', () => {
    const t = generalInvoiceTotals([{ quantity: 2.5, ratePaise: 333 }], 0, false, '33', '33');
    expect(t.totalPaise).toBe(833);
  });
});

describe('recurringDate', () => {
  it('monthly on the 1st for 2 years gives 24 dates ending 1 Nov 2028', () => {
    const dates = Array.from({ length: 24 }, (_, k) => recurringDate('2026-12-01', 'MONTHLY', k));
    expect(dates[0]).toBe('2026-12-01');
    expect(dates[1]).toBe('2027-01-01');
    expect(dates[23]).toBe('2028-11-01');
    expect(new Set(dates).size).toBe(24);
  });

  it('clamps to the last day of a shorter month without drifting', () => {
    expect(recurringDate('2027-01-31', 'MONTHLY', 1)).toBe('2027-02-28');
    expect(recurringDate('2027-01-31', 'MONTHLY', 2)).toBe('2027-03-31');
    expect(recurringDate('2028-02-29', 'YEARLY', 1)).toBe('2029-02-28');
  });

  it('nextDate stops after the end date', () => {
    const r = { startOn: '2026-12-01', endOn: '2028-11-01', frequency: 'MONTHLY' };
    expect(nextDate(r, 23)).toBe('2028-11-01');
    expect(nextDate(r, 24)).toBeNull();
  });
});

describe('normaliseGeneral', () => {
  it('accepts the Glens invoice and tidies values', () => {
    const d = normaliseGeneral(base({ buyer: { ...base().buyer, gstin: ' 33aagcg8023n1zf ' } }), '2026-12-03');
    expect(d.buyer.gstin).toBe('33AAGCG8023N1ZF');
    expect(d.paidOn).toBe('');
  });

  it.each([
    ['future date', { issuedOn: '2026-12-04' }, 'future'],
    ['earlier financial year', { issuedOn: '2026-03-31', dueOn: '2026-04-30' }, 'current financial year'],
    ['no lines', { lines: [] }, 'at least one line'],
    ['bad GST rate', { gstRatePct: 15 as never }, 'GST rate'],
    ['due before invoice', { dueOn: '2026-11-30' }, 'due date'],
    ['paid without date', { paymentMode: 'UPI' as const, paidOn: '' }, 'payment date'],
    ['e-mail without address', { sendEmail: true, buyer: { ...base().buyer, email: '' } }, 'e-mail'],
    ['bad HSN', { lines: [{ ...base().lines[0], hsnSac: '12' }] }, 'HSN'],
    ['zero quantity', { lines: [{ ...base().lines[0], quantity: 0 }] }, 'quantity'],
  ])('refuses %s', (_n, over, msg) => {
    expect(() => normaliseGeneral(base(over as Partial<GeneralInvoiceInput>), '2026-12-03')).toThrow(new RegExp(msg, 'i'));
  });

  it('recurring periods are DUE invoices dated their schedule day', () => {
    const { companyId, buyer, lines, gstRatePct, ratesIncludeGst, notes, sendEmail } = base();
    const d = periodInvoice({ companyId, buyer, lines, gstRatePct, ratesIncludeGst, notes, sendEmail }, '2027-01-01', 7, '2027-01-01');
    expect(d.paymentMode).toBe('DUE');
    expect(d.issuedOn).toBe('2027-01-01');
    expect(d.dueOn).toBe('2027-01-08');
  });
});

describe('accountsEmails', () => {
  it('splits, tidies and de-duplicates the accounts copy addresses', () => {
    const { accountsEmails } = jest.requireActual('@veetracer/shared') as typeof import('@veetracer/shared');
    expect(accountsEmails('mintplus.circle@gmail.com, parthanbdl@gmail.com')).toEqual(['mintplus.circle@gmail.com', 'parthanbdl@gmail.com']);
    expect(accountsEmails(' A@x.in;a@x.in  b@y.in ')).toEqual(['a@x.in', 'b@y.in']);
    expect(accountsEmails('')).toEqual([]);
    expect(accountsEmails(null)).toEqual([]);
  });

  it('the settings check accepts lists and refuses junk', () => {
    const re = /^[\s,;]*([^\s@,;]+@[^\s@,;]+\.[^\s@,;]+[\s,;]*)*$/;
    expect(re.test('mintplus.circle@gmail.com, parthanbdl@gmail.com')).toBe(true);
    expect(re.test('')).toBe(true);
    expect(re.test('not an email')).toBe(false);
    expect(re.test('a@b.in, oops')).toBe(false);
  });
});
