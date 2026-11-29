import { PrismaClient } from '@prisma/client';
import { AttendanceRowDto, TravelClaimReportRow, VISIT_MIN_SEC, VisitLogReportRow, VisitOutcome } from '@veetracer/shared';
import { localDayKey } from '../summarizer/tz';
import { ObjInfo } from './report-queries';

interface Range {
  gte: Date;
  lt: Date;
}

/** People (PERSON objects) in the report scope: visits and travel claims are about staff phones. */
const people = (objects: Map<string, ObjInfo>) => [...objects.keys()].filter((id) => objects.get(id)!.type === 'PERSON');

/** VISIT_LOG: every stop of a person at least `minSec` long (default 10 min), with what the employee marked. */
export async function visitLogReport(
  prisma: PrismaClient,
  objects: Map<string, ObjInfo>,
  range: Range,
  maxRows: number,
  minSec = VISIT_MIN_SEC,
): Promise<{ rows: VisitLogReportRow[]; totals: Record<string, number>; totalRows: number }> {
  const ids = people(objects);
  if (!ids.length) return { rows: [], totals: { visits: 0, met: 0, orders: 0, durationSec: 0 }, totalRows: 0 };
  const stops = await prisma.stop.findMany({
    where: { objectId: { in: ids }, startTime: { gte: range.gte, lt: range.lt }, durationSec: { gte: minSec } },
    orderBy: [{ startTime: 'asc' }],
    select: { objectId: true, startTime: true, endTime: true, durationSec: true, lat: true, lng: true, address: true },
  });
  const notes = stops.length
    ? await prisma.visitNote.findMany({ where: { objectId: { in: ids }, startTime: { gte: range.gte, lt: range.lt } }, select: { objectId: true, startTime: true, outcome: true, note: true } })
    : [];
  const noteOf = new Map(notes.map((n) => [`${n.objectId}|${n.startTime.getTime()}`, n]));
  const all: VisitLogReportRow[] = stops.map((s) => {
    const o = objects.get(s.objectId)!;
    const n = noteOf.get(`${s.objectId}|${s.startTime.getTime()}`);
    return {
      objectId: s.objectId,
      objectName: o.name,
      plateNumber: o.plateNumber,
      branchName: o.branchName,
      startTime: s.startTime.toISOString(),
      endTime: s.endTime.toISOString(),
      durationSec: s.durationSec,
      lat: s.lat,
      lng: s.lng,
      address: s.address,
      outcome: (n?.outcome as VisitOutcome | undefined) ?? null,
      note: n?.note ?? null,
    };
  });
  all.sort((a, b) => a.objectName.localeCompare(b.objectName) || a.startTime.localeCompare(b.startTime));
  const totals = {
    visits: all.length,
    met: all.filter((r) => r.outcome === 'MET').length,
    orders: all.filter((r) => r.outcome === 'ORDER').length,
    durationSec: all.reduce((a, r) => a + r.durationSec, 0),
  };
  return { rows: all.slice(0, maxRows), totals, totalRows: all.length };
}

/** Personal time outside per person: the outings employees (or admins) marked personal, as [from, to] epoch ms. */
export function personalWindows(rows: AttendanceRowDto[], now: number): Map<string, [number, number][]> {
  const out = new Map<string, [number, number][]>();
  for (const r of rows) {
    for (const o of r.outings) {
      if (o.kind !== 'PERSONAL') continue;
      const list = out.get(r.objectId) ?? [];
      list.push([Date.parse(o.leftAt), o.returnedAt ? Date.parse(o.returnedAt) : now]);
      out.set(r.objectId, list);
    }
  }
  return out;
}

/**
 * TRAVEL_CLAIM: km per person per day from the stored trips, minus trips that started during a personal outing,
 * times the rate per km.
 */
export async function travelClaimReport(
  prisma: PrismaClient,
  objects: Map<string, ObjInfo>,
  range: Range,
  tz: string,
  ratePerKm: number,
  personal: Map<string, [number, number][]>,
  maxRows: number,
): Promise<{ rows: TravelClaimReportRow[]; totals: Record<string, number>; totalRows: number }> {
  const ids = people(objects);
  const zero = { vehicles: 0, distanceKm: 0, personalKm: 0, claimKm: 0, amount: 0, trips: 0 };
  if (!ids.length) return { rows: [], totals: zero, totalRows: 0 };
  const trips = await prisma.trip.findMany({
    where: { objectId: { in: ids }, startTime: { gte: range.gte, lt: range.lt } },
    select: { objectId: true, startTime: true, distanceKm: true },
  });
  const key = (o: string, d: string) => `${o}|${d}`;
  const acc = new Map<string, { objectId: string; day: string; distanceKm: number; personalKm: number; trips: number }>();
  for (const t of trips) {
    const day = localDayKey(t.startTime.getTime(), tz);
    const k = key(t.objectId, day);
    const a = acc.get(k) ?? { objectId: t.objectId, day, distanceKm: 0, personalKm: 0, trips: 0 };
    a.distanceKm += t.distanceKm;
    a.trips++;
    const at = t.startTime.getTime();
    if ((personal.get(t.objectId) ?? []).some(([from, to]) => at >= from && at <= to)) a.personalKm += t.distanceKm;
    acc.set(k, a);
  }
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const rate = ratePerKm > 0 ? ratePerKm : 0;
  const all: TravelClaimReportRow[] = [...acc.values()].map((a) => {
    const o = objects.get(a.objectId)!;
    const claimKm = r2(Math.max(0, a.distanceKm - a.personalKm));
    return {
      objectId: a.objectId,
      objectName: o.name,
      plateNumber: o.plateNumber,
      branchName: o.branchName,
      day: a.day,
      distanceKm: r2(a.distanceKm),
      personalKm: r2(a.personalKm),
      claimKm,
      ratePerKm: rate,
      amount: Math.round(claimKm * rate),
      trips: a.trips,
    };
  });
  all.sort((a, b) => a.objectName.localeCompare(b.objectName) || a.day.localeCompare(b.day));
  const sum = (k: 'distanceKm' | 'personalKm' | 'claimKm' | 'amount' | 'trips') => r2(all.reduce((s, r) => s + r[k], 0));
  return {
    rows: all.slice(0, maxRows),
    totals: { vehicles: new Set(all.map((r) => r.objectId)).size, distanceKm: sum('distanceKm'), personalKm: sum('personalKm'), claimKm: sum('claimKm'), amount: sum('amount'), trips: sum('trips') },
    totalRows: all.length,
  };
}
