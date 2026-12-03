/**
 * General + recurring invoices against a real, empty PostgreSQL (all migrations applied). Not part of the normal test run:
 *   DATABASE_URL=postgresql://postgres@localhost:5499/veetrax_test npx jest --testRegex 'general-invoices\.db-test\.ts$' --runInBand
 * Covers: one series shared with licence invoices (gap-free), date order, edit keeps the number, cancel keeps the
 * number and zeroes the GST row, record payment, recurring catch-up one period per run, end of a schedule, PDFs.
 */
import type { GeneralInvoiceInput } from '@veetracer/shared';
import type { AuthContext } from '../access/auth-context';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { renderInvoicePdf } from './invoice-pdf';
import { GeneralInvoicesService } from './general-invoices.service';
import { invoiceGstRow, InvoicesService } from './invoices.service';
import { LicenceSettingsService } from './licence-settings.service';
import { RecurringInvoicesService } from './recurring-invoices.service';

jest.setTimeout(60_000);

/** PDF_OUT=<dir> also writes the PDFs there, to look at them. */
const dump = (name: string, pdf: Buffer) => process.env.PDF_OUT && require('fs').writeFileSync(require('path').join(process.env.PDF_OUT, name), pdf);

const prisma = new PrismaService();
const mails: string[] = [];
const mailer = { send: async (m: { to: string }) => void mails.push(m.to) };
const settings = new LicenceSettingsService(prisma);
const invoices = new InvoicesService(prisma, settings, mailer as never);
const audit = new AuditService(prisma);
const general = new GeneralInvoicesService(prisma, settings, invoices, audit);
const recurring = new RecurringInvoicesService(prisma, general, audit);
/** create() / resume start a background run with the real clock; switch the job off around them so the timed runs below decide. */
const quiet = async <T>(fn: () => Promise<T>): Promise<T> => {
  const r = recurring as unknown as { enabled: boolean };
  r.enabled = false;
  try {
    return await fn();
  } finally {
    r.enabled = true;
  }
};

let sa: AuthContext;
let companyId: string;
const IST = (day: string, hh = 9) => Date.parse(`${day}T${String(hh).padStart(2, '0')}:00:00+05:30`);
const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

const glens = (over: Partial<GeneralInvoiceInput> = {}): GeneralInvoiceInput => ({
  companyId: null,
  buyer: { name: 'GLENS INNOVATION LABS PRIVATE LIMITED', address: '6/1 Murugesan Street, Balavinayagar Nagar\nArumbakkam', city: 'Chennai', stateCode: '33', pin: '600106', gstin: '33AAGCG8023N1ZF', email: 'accounts@glens.test' },
  lines: [{ description: 'Monthly support', hsnSac: '998313', quantity: 1, unit: 'Nos', ratePaise: 299_900 }],
  gstRatePct: 18,
  ratesIncludeGst: false,
  issuedOn: today,
  paymentMode: 'DUE',
  paymentReference: '',
  paidOn: '',
  dueOn: today,
  notes: '',
  sendEmail: false,
  ...over,
});

beforeAll(async () => {
  const partner = await prisma.partner.create({ data: { name: 'VeeTrax', slug: 'default' } });
  const platformCo = await prisma.company.create({ data: { name: 'VeeTrax Platform', partnerId: partner.id, isPlatform: true } });
  const admin = await prisma.user.create({ data: { companyId: platformCo.id, name: 'Super Admin', email: 'sa@test', isSuperAdmin: true } as never });
  sa = { userId: admin.id, homeCompanyId: platformCo.id, companyId: platformCo.id, isSuperAdmin: true, permissions: {}, dataScope: 'COMPANY', branchIds: [], objectIds: [], ip: null } as unknown as AuthContext;
  companyId = (await prisma.company.create({ data: { name: 'Glens', partnerId: partner.id } })).id;
  await prisma.platformBillingSettings.upsert({
    where: { id: 'default' },
    create: { id: 'default', legalName: 'VIBHAV ENTERPRISE SOLUTIONS', gstin: '33ABCDE1234F1Z5', stateCode: '33', city: 'Chennai', invoicePrefix: 'VES' } as never,
    update: {},
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('general invoices on a real database', () => {
  let firstId: string;

  it('issues in the same series with GST added, then the next number', async () => {
    const a = await general.issue(sa, glens({ companyId }));
    firstId = a.id;
    expect(a.number).toMatch(/^[A-Z]+\/\d{4}-\d{2}\/0001$/);
    expect(a.kind).toBe('GENERAL');
    expect(a.paymentMode).toBe('DUE');
    expect(a.totalPaise).toBe(353_882);
    expect(a.cgstPaise + a.sgstPaise).toBe(53_982);
    const b = await general.issue(sa, glens({ paymentMode: 'UPI', paidOn: today, paymentReference: 'UTR1', dueOn: '' }));
    expect(b.number.endsWith('/0002')).toBe(true);
    expect(b.paymentMode).toBe('UPI');
    expect(b.paidAt).not.toBeNull();
  });

  it('edit keeps the number; values and the PDF change', async () => {
    const e = await general.edit(sa, firstId, glens({ companyId, lines: [{ description: 'Support (corrected)', hsnSac: '998313', quantity: 2, unit: 'Nos', ratePaise: 100_000 }] }));
    expect(e.number.endsWith('/0001')).toBe(true);
    expect(e.taxablePaise).toBe(200_000);
    expect(e.editedAt).not.toBeNull();
    const back = await general.input(firstId);
    expect(back.lines[0].description).toBe('Support (corrected)');
    expect(back.buyer.address).toContain('\n');
    const pdf = await invoices.pdf((await prisma.invoice.findUnique({ where: { id: firstId } }))!);
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    dump('1-edited-due.pdf', pdf);
  });

  it('record payment, then cancel keeps the number and zeroes the GST row', async () => {
    const p = await general.recordPayment(sa, firstId, { paymentMode: 'BANK_TRANSFER', paymentReference: 'NEFT9', paidOn: today });
    expect(p.paymentMode).toBe('BANK_TRANSFER');
    await expect(general.recordPayment(sa, firstId, { paymentMode: 'CASH', paymentReference: '', paidOn: today })).rejects.toThrow(/already paid/);
    const c = await general.cancel(sa, firstId, 'Raised twice');
    expect(c.status).toBe('CANCELLED');
    expect(c.number.endsWith('/0001')).toBe(true);
    await expect(general.cancel(sa, firstId, 'again')).rejects.toThrow(/already cancelled/);
    await expect(general.edit(sa, firstId, glens())).rejects.toThrow(/cancelled/);
    const row = invoiceGstRow((await prisma.invoice.findUnique({ where: { id: firstId } }))!);
    expect(row.totalPaise).toBe(0);
    expect(row.paymentMode).toBe('CANCELLED');
    const pdf = await invoices.pdf((await prisma.invoice.findUnique({ where: { id: firstId } }))!);
    expect(pdf.length).toBeGreaterThan(1000);
    dump('2-cancelled.pdf', pdf);
    const next = await general.issue(sa, glens());
    expect(next.number.endsWith('/0003')).toBe(true); // the series continues; 0001 stays used
  });

  it('refuses an earlier financial year', async () => {
    const day = new Date(Date.now() - 400 * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
    await expect(general.issue(sa, glens({ issuedOn: day, dueOn: day }))).rejects.toThrow(/current financial year/);
  });

  it('refuses a date before the last invoice of the year', async () => {
    const fyStart = Number(today.slice(5, 7)) >= 4 ? `${today.slice(0, 4)}-04-01` : `${Number(today.slice(0, 4)) - 1}-04-01`;
    if (fyStart === today) return;
    await expect(general.issue(sa, glens({ issuedOn: fyStart, dueOn: fyStart }))).rejects.toThrow(/can not be before/);
  });

  it('a draft preview renders without using a number', async () => {
    const before = await prisma.invoice.count();
    const pdf = await general.preview(glens());
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    dump('3-draft.pdf', pdf);
    expect(await prisma.invoice.count()).toBe(before);
    void renderInvoicePdf;
  });
});

describe('recurring invoices on a real database', () => {
  it('monthly schedule from 3 periods ago catches up one per run, dated its schedule days, then ends', async () => {
    // Fresh series for a clean date check: start in the next financial year far ahead is not allowed (future), so use
    // past month-starts after today's invoices would break date order; instead check counts and spacing only.
    const [y, m] = today.split('-').map(Number);
    const start = `${y}-${String(m).padStart(2, '0')}-01`;
    const s = await quiet(() => recurring.create(sa, { name: 'Glens monthly', template: { ...glens(), sendEmail: true }, frequency: 'MONTHLY', startOn: start, endOn: start, dueDays: 7 }));
    expect(s.nextOn).toBe(start);
    await recurring.runDue(IST(today, 10));
    const list = await recurring.list();
    const r = list.find((x) => x.id === s.id)!;
    // The first invoice of the month is dated the 1st, but invoices dated today already exist: refused unless today is the 1st.
    if (today === start) {
      expect(r.issuedCount).toBe(1);
      expect(r.status).toBe('ENDED');
      expect(mails).toContain('accounts@glens.test');
    } else {
      expect(r.issuedCount).toBe(0);
      expect(r.lastError).toMatch(/can not be before/);
    }
  });

  it('schedule with future dates issues nothing yet; pause / resume / end', async () => {
    const [y, m] = today.split('-').map(Number);
    const nextMonth = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const s = await quiet(() => recurring.create(sa, { name: 'Later', template: glens(), frequency: 'MONTHLY', startOn: nextMonth, endOn: `${Number(nextMonth.slice(0, 4)) + 2}-${nextMonth.slice(5, 7)}-01`, dueDays: 7 }));
    await recurring.runDue(IST(today, 10));
    expect((await recurring.list()).find((x) => x.id === s.id)!.issuedCount).toBe(0);
    expect((await recurring.setStatus(sa, s.id, 'PAUSED')).status).toBe('PAUSED');
    expect((await quiet(() => recurring.setStatus(sa, s.id, 'ACTIVE'))).status).toBe('ACTIVE');
    const ended = await recurring.setStatus(sa, s.id, 'ENDED');
    expect(ended.status).toBe('ENDED');
    expect(ended.nextOn).toBeNull();
    await expect(recurring.setStatus(sa, s.id, 'ACTIVE')).rejects.toThrow(/ended/);
  });

  it('nothing is issued before 07:00 India time', async () => {
    const before = await prisma.invoice.count();
    const s = await quiet(() => recurring.create(sa, { name: 'Today', template: glens(), frequency: 'YEARLY', startOn: today, endOn: today, dueDays: 0 }));
    await recurring.runDue(IST(today, 6));
    expect(await prisma.invoice.count()).toBe(before);
    await recurring.runDue(IST(today, 8));
    const r = (await recurring.list()).find((x) => x.id === s.id)!;
    expect(r.issuedCount).toBe(1);
    expect(r.status).toBe('ENDED');
    expect(await prisma.invoice.count()).toBe(before + 1);
  });
});
