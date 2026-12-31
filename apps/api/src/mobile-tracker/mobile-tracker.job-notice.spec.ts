import { MobileTrackerService } from './mobile-tracker.service';

type Job = { id: string; title: string; status: string; day: string; windowFrom: number | null; phoneToldStatus: string | null; customer: { name: string } | null };

function build(jobs: Job[]) {
  const updated: unknown[] = [];
  const prisma = {
    deviceAssignment: { findFirst: jest.fn().mockResolvedValue({ objectId: 'p1', object: { companyId: 'c1' } }) },
    fieldJob: { findMany: jest.fn().mockResolvedValue(jobs), update: jest.fn((a: unknown) => (updated.push(a), a)) },
    $transaction: jest.fn((ops: unknown[]) => Promise.resolve(ops)),
  };
  const attendance = { timezone: jest.fn().mockResolvedValue('Asia/Kolkata') };
  const service = new (MobileTrackerService as unknown as new (...a: unknown[]) => MobileTrackerService)(prisma, {}, {}, {}, {}, {}, {}, attendance);
  return { service, prisma, updated };
}

// 2026-12-31 10:00 IST
const NOW = Date.parse('2026-12-31T04:30:00Z');
const job = (o: Partial<Job>): Job => ({ id: 'aaaaaaaa-1', title: 'AC service', status: 'ASSIGNED', day: '2026-12-31', windowFrom: 600, phoneToldStatus: null, customer: { name: 'Kumar Traders' }, ...o });

describe('job notifications on the upload reply (no Firebase)', () => {
  it('tells one new job once, with the time', async () => {
    const { service, updated } = build([job({})]);
    const a = await service.jobNotice('d1', NOW);
    expect(a?.title).toBe('New job: Kumar Traders');
    expect(a?.text).toContain('today 10:00');
    expect(updated).toEqual([{ where: { id: 'aaaaaaaa-1' }, data: { phoneToldStatus: 'ASSIGNED' } }]);
  });

  it('skips jobs already told in that status', async () => {
    const { service } = build([job({ phoneToldStatus: 'ASSIGNED' })]);
    expect(await service.jobNotice('d1', NOW)).toBeNull();
  });

  it('tells a cancelled job even if it was told as new before', async () => {
    const { service } = build([job({ status: 'CANCELLED', phoneToldStatus: 'ASSIGNED', day: '2027-01-01', windowFrom: null })]);
    const a = await service.jobNotice('d1', NOW);
    expect(a?.title).toBe('Job cancelled: Kumar Traders');
    expect(a?.text).toContain('tomorrow is cancelled');
  });

  it('sums up several changes in one notification', async () => {
    const { service } = build([job({}), job({ id: 'bbbbbbbb-2' }), job({ id: 'cccccccc-3', status: 'CANCELLED' })]);
    const a = await service.jobNotice('d1', NOW);
    expect(a?.title).toBe('Jobs changed: 2 new jobs, 1 cancelled');
  });
});
