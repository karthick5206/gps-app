import type { AttendanceRowDto } from '@veetracer/shared';
import { personalWindows, travelClaimReport, visitLogReport } from './field-reports';
import type { ObjInfo } from './report-queries';

const objects = new Map<string, ObjInfo>([
  ['p1', { name: 'Ravi', plateNumber: null, branchId: null, branchName: null, type: 'PERSON', vehicleType: null, speedLimitKph: null }],
  ['v1', { name: 'Van', plateNumber: 'TN 01', branchId: null, branchName: null, type: 'VEHICLE', vehicleType: 'VAN', speedLimitKph: null }],
]);
const range = { gte: new Date('2026-11-28T18:30:00Z'), lt: new Date('2026-11-29T18:30:00Z') };
const T = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 29, h - 5, m - 30)); // IST → UTC

describe('visitLogReport', () => {
  it('stops of people with the employee outcome; vehicles left out', async () => {
    const prisma = {
      stop: { findMany: jest.fn(async (q: { where: { objectId: { in: string[] } } }) => {
        expect(q.where.objectId.in).toEqual(['p1']);
        return [
          { objectId: 'p1', startTime: T(10), endTime: T(10, 40), durationSec: 2400, lat: 13, lng: 80, address: 'Customer A' },
          { objectId: 'p1', startTime: T(12), endTime: T(12, 15), durationSec: 900, lat: 13.1, lng: 80.1, address: null },
        ];
      }) },
      visitNote: { findMany: jest.fn(async () => [{ objectId: 'p1', startTime: T(10), outcome: 'ORDER', note: '20 boxes' }]) },
    };
    const r = await visitLogReport(prisma as never, objects, range, 100);
    expect(r.rows.map((x) => [x.address, x.outcome, x.note])).toEqual([['Customer A', 'ORDER', '20 boxes'], [null, null, null]]);
    expect(r.totals).toEqual({ visits: 2, met: 0, orders: 1, durationSec: 3300 });
  });
});

describe('travelClaimReport', () => {
  it('km per day minus trips started in a personal outing, times the rate', async () => {
    const prisma = {
      trip: { findMany: jest.fn(async () => [
        { objectId: 'p1', startTime: T(9), distanceKm: 12.5 },
        { objectId: 'p1', startTime: T(13, 10), distanceKm: 4 }, // during a personal outing
        { objectId: 'p1', startTime: T(17), distanceKm: 10 },
      ]) },
    };
    const att = [{ objectId: 'p1', outings: [{ leftAt: T(13).toISOString(), returnedAt: T(14).toISOString(), kind: 'PERSONAL' }, { leftAt: T(15).toISOString(), returnedAt: T(16).toISOString(), kind: 'OFFICIAL' }] }] as unknown as AttendanceRowDto[];
    const r = await travelClaimReport(prisma as never, objects, range, 'Asia/Kolkata', 4, personalWindows(att, Date.now()), 100);
    expect(r.rows).toEqual([expect.objectContaining({ day: '2026-11-29', distanceKm: 26.5, personalKm: 4, claimKm: 22.5, ratePerKm: 4, amount: 90, trips: 3 })]);
    expect(r.totals).toMatchObject({ vehicles: 1, claimKm: 22.5, amount: 90 });
  });
});
