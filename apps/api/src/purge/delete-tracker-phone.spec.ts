import { FinancialRecordsException } from './financial-guard';
import { PurgeService } from './purge.service';

const DEV = '11111111-1111-4111-8111-111111111111';
const CO = '22222222-2222-4222-8222-222222222222';
const PERSON = '33333333-3333-4333-8333-333333333333';
const PHONE = '919000012345';

/** deleteTrackerPhone ("Delete account" in the Tracker app) with the purge stubbed: what it purges in each case. */
function setup(o: {
  accountType: 'BUSINESS' | 'INDIVIDUAL' | 'FAMILY';
  otherPhones?: number;
  users?: { mobile: string | null; isSuperAdmin?: boolean }[];
  personTrackedElsewhere?: boolean;
  invoices?: number;
}) {
  const prisma = {
    device: {
      findUnique: jest.fn(async () => ({
        uniqueId: PHONE,
        companyId: CO,
        company: { name: 'Ravi', accountType: o.accountType, isPlatform: false },
        assignments: [{ objectId: PERSON, object: { type: 'PERSON' } }],
      })),
      count: jest.fn(async () => o.otherPhones ?? 0),
    },
    user: { findMany: jest.fn(async () => (o.users ?? []).map((u) => ({ isSuperAdmin: false, ...u }))) },
    trackedObject: { findMany: jest.fn(async () => [{ id: PERSON }]) },
    // Counted after the device purge removed this phone's own assignment rows.
    deviceAssignment: { count: jest.fn(async () => (o.personTrackedElsewhere ? 1 : 0)) },
    partner: { findUnique: jest.fn(async () => null) },
    invoice: { count: jest.fn(async () => o.invoices ?? 0) },
    creditNote: { count: jest.fn(async () => 0) },
    licenceOrder: { count: jest.fn(async () => 0) },
    upiPaymentClaim: { count: jest.fn(async () => 0) },
  };
  const audit = { recordSystem: jest.fn(async () => undefined) };
  const svc = new PurgeService(prisma as never, {} as never, audit as never);
  const execute = jest.fn(async (_kind: string, _id: string, ..._rest: unknown[]) => 5);
  (svc as unknown as { execute: typeof execute }).execute = execute;
  const purged = () => execute.mock.calls.map((c) => [c[0], c[1]] as [string, string]);
  return { svc, execute, purged };
}

describe('Delete account in the Tracker app', () => {
  it('a phone that owns its personal account (only its own login) deletes the whole account', async () => {
    const { svc, purged } = setup({ accountType: 'INDIVIDUAL', users: [{ mobile: `+${PHONE}` }] });
    await expect(svc.deleteTrackerPhone(DEV, null)).resolves.toMatchObject({ scope: 'account' });
    expect(purged()).toEqual([['company', CO]]);
  });

  it('a phone in a family account with other phones deletes itself and its person, not the account', async () => {
    const { svc, purged } = setup({ accountType: 'FAMILY', otherPhones: 1, users: [{ mobile: `+${PHONE}` }] });
    await expect(svc.deleteTrackerPhone(DEV, null)).resolves.toMatchObject({ scope: 'phone', deletedRows: 10 });
    expect(purged()).toEqual([['device', DEV], ['object', PERSON]]);
  });

  it('a phone in a personal account that has another login (the owner) never deletes that account', async () => {
    const { svc, purged } = setup({ accountType: 'INDIVIDUAL', users: [{ mobile: `+${PHONE}` }, { mobile: '+919999999999' }] });
    await expect(svc.deleteTrackerPhone(DEV, null)).resolves.toMatchObject({ scope: 'phone' });
    expect(purged()).toEqual([['device', DEV], ['object', PERSON]]);
  });

  it('a person another device has tracked stays when the phone is deleted', async () => {
    const { svc, purged } = setup({ accountType: 'FAMILY', otherPhones: 1, personTrackedElsewhere: true });
    await svc.deleteTrackerPhone(DEV, null);
    expect(purged()).toEqual([['device', DEV]]);
  });

  it('a business phone deletes only the phone (and its location history); the company keeps its person and records', async () => {
    const { svc, purged } = setup({ accountType: 'BUSINESS', users: [] });
    await expect(svc.deleteTrackerPhone(DEV, null)).resolves.toMatchObject({ scope: 'phone' });
    expect(purged()).toEqual([['device', DEV]]);
  });

  it('R-36: a personal account with tax invoices is refused and nothing is deleted', async () => {
    const { svc, execute } = setup({ accountType: 'INDIVIDUAL', users: [{ mobile: `+${PHONE}` }], invoices: 1 });
    await expect(svc.deleteTrackerPhone(DEV, null)).rejects.toBeInstanceOf(FinancialRecordsException);
    expect(execute).not.toHaveBeenCalled();
  });
});
