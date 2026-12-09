import { GeneralProformaInput } from '@veetracer/shared';
import { GeneralInvoicesService } from './general-invoices.service';

const input = (over: Partial<GeneralProformaInput> = {}): GeneralProformaInput => ({
  companyId: null,
  buyer: { name: 'GREENPARK HOTELS AND RESORTS LIMITED', address: '183, NSK Salai', city: 'Chennai', stateCode: '33', pin: '600026', gstin: '33AAACD6747L1ZH', email: '' },
  lines: [{ description: 'GPS vehicle tracking - two years subscription plan', hsnSac: '85269190', quantity: 1, unit: 'Nos', ratePaise: 420_000 }],
  gstRatePct: 18,
  ratesIncludeGst: false,
  notes: '',
  validDays: 15,
  ...over,
});

const ctx = { userId: 'u1' } as never;

function setup(rows: Record<string, unknown>[] = []) {
  const created: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];
  const prisma = {
    company: { findUnique: jest.fn(async () => ({ id: 'c1' })) },
    licenceProforma: {
      aggregate: jest.fn(async () => ({ _max: { seq: 2 } })),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return { id: 'pf3', ...data };
      }),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => rows.find((r) => r.id === where.id) ?? null),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        updates.push(data);
        return data;
      }),
    },
  };
  const settings = { get: jest.fn(async () => ({ invoicePrefix: 'VES', stateCode: '33', terms: '', footerNote: '' })), logo: jest.fn(async () => null) };
  const audit = { record: jest.fn(async () => undefined) };
  const svc = new GeneralInvoicesService(prisma as never, settings as never, {} as never, audit as never);
  return { svc, prisma, created, updates, audit };
}

describe('general pro-formas', () => {
  it('takes the next pro-forma number and stores a pro-forma snapshot (not a tax invoice)', async () => {
    const { svc, created } = setup();
    const r = await svc.createProforma(ctx, input());
    expect(r.number).toMatch(/^VES\/PI\/\d{4}-\d{2}\/0003$/);
    const row = created[0] as { totalPaise: number; request: { general: boolean; items: unknown[] }; snapshot: { proforma?: { validUntil: string }; dueAt: string | null; lines: { hsnSac: string }[] } };
    expect(row.totalPaise).toBe(495_600); // ₹4,200 + 18 % GST
    expect(row.request.general).toBe(true);
    expect(row.request.items).toEqual([]);
    expect(row.snapshot.proforma?.validUntil).toBeTruthy();
    expect(row.snapshot.dueAt).toBeNull();
    expect(row.snapshot.lines[0].hsnSac).toBe('85269190');
  });

  it('refuses a bad validity and an empty buyer', async () => {
    const { svc } = setup();
    await expect(svc.createProforma(ctx, input({ validDays: 0 }))).rejects.toThrow('Valid for must be 1 to 365 days');
    await expect(svc.createProforma(ctx, input({ buyer: { ...input().buyer, name: ' ' } }))).rejects.toThrow('Enter the customer name');
  });

  it('only general, open pro-formas can be edited or converted', async () => {
    const issuedAt = new Date('2026-12-09T09:00:00Z');
    const { svc } = setup([
      { id: 'lic', request: { items: [{ type: 'GPS_DEVICE', quantity: 1 }] }, status: 'OPEN', issuedAt },
      { id: 'paid', request: { general: true }, status: 'PAID', issuedAt },
      { id: 'open', request: { general: true }, status: 'OPEN', issuedAt },
    ]);
    await expect(svc.editProforma(ctx, 'lic', input())).rejects.toThrow('General pro-forma not found');
    await expect(svc.editProforma(ctx, 'paid', input())).rejects.toThrow('already paid');
    await expect(svc.convertProforma(ctx, 'open', { ...input(), issuedOn: '2026-12-09', paymentMode: 'DUE', paymentReference: '', paidOn: '', dueOn: '2026-12-09', sendEmail: false })).rejects.toThrow('Choose how it was paid');
  });
});
