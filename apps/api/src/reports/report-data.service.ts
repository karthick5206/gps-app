import { BadRequestException, ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BATTERY_REPORT_MAX_DAYS, REPORT_FEATURE, RAW_POSITION_REPORTS, ReportArchiveNotice, TIMED_REPORT_TYPES } from '@veetracer/shared';
import {
  AlertDto,
  DailySummaryDto,
  DistanceReportRow,
  EngineHoursReportRow,
  GeofenceVisitDto,
  ReportPeriod,
  ReportRequest,
  ReportResponse,
  ReportScope,
  ReportType,
  StopDto,
  SummaryReportRow,
  TripDto,
  SHARED_VEHICLE_REPORTS,
} from '@veetracer/shared';
import { objectScopeWhere } from '../access/access-rules';
import { AuthContext, SharedVehicle } from '../access/auth-context';
import { toAlertDto } from '../alerts/alert-dto';
import { stopDto, tripDto } from '../history/history.service';
import { LicencePolicyService } from '../licences/licence-policy.service';
import { PrismaService } from '../prisma/prisma.service';
import { skipFlags } from '../summarizer/positions';
import { addDays, daysBetween, isDayKey, localDayKey, localMidnight } from '../summarizer/tz';
import { aggregateSummaries, intersectScope, summaryTotals } from './aggregate';
import {
  alertTypeFilter,
  consolidated,
  continuousDrivingReport,
  deviceStatusReport,
  driversReport,
  eventSummary,
  geofenceSummary,
  ignition,
  ObjInfo,
  overspeed,
  positions,
  QueryCtx,
} from './report-queries';
import { AttendanceService } from '../attendance/attendance.service';
import { attendanceCorrectionsReport, attendanceDailyReport, attendanceOutingsReport, attendanceSummaryReport, attendancePayrollReport } from './attendance-reports';
import { documentsReport } from './documents-report';
import { attachPoiNames, poiVisitsReport } from './poi-visits-report';
import { fuelEventsReport, fuelReport } from './fuel-report';
import { GEOFENCE_DISTANCE_MAX_DAYS, geofenceDistanceReport } from './geofence-distance-report';
import { mileageReport } from './mileage-report';
import { batteryHealthReport, idleCostRows, latestFuelPrices } from './vehicle-health-report';
import { personalWindows, travelClaimReport, visitLogReport } from './field-reports';
import { companyFeatures } from '../common/company-features';
import { ioDailyReport, ioSessionsReport } from './io-report';
import { plannedTripsReport, tripPerformanceReport } from './planned-trips-report';
import { AddressEnricher, pointField } from './address-enricher';
import { tripSafetyRows, tripSafetyTypes } from './trip-safety-report';

export const REPORT_JSON_MAX_ROWS = 10_000;
export const REPORT_MAX_DAYS = 366;

/** Everything needed to show or render one report section. */
export interface ReportData extends ReportResponse {
  companyName: string;
  tz: string;
  /** True when more rows matched than were returned. */
  truncated: boolean;
  totalRows: number;
}

/** "HH:mm" → minutes after midnight; `fallback` when absent. */
export function minutesOf(hhmm: string | undefined, fallback: number): number {
  if (!hhmm) return fallback;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/**
 * The report's time window (ms, `lt` exclusive). Whole days by default; TIMED_REPORT_TYPES with `fromTime` / `toTime`
 * start at that minute of the first day and end after that minute of the last day (company timezone).
 */
export function reportWindow(req: ReportRequest, tz: string): { gte: number; lt: number; timed: boolean; fromTime?: string; toTime?: string } {
  const dayStart = localMidnight(req.from, tz);
  const dayEnd = localMidnight(addDays(req.to, 1), tz);
  const timed = TIMED_REPORT_TYPES.includes(req.type) && !!(req.fromTime || req.toTime);
  if (!timed) return { gte: dayStart, lt: dayEnd, timed: false };
  const fromMin = minutesOf(req.fromTime, 0);
  const toMin = minutesOf(req.toTime, 1439);
  // Minutes are added to the local midnight; India has no daylight saving, and elsewhere a DST day shifts by at most an hour.
  const gte = dayStart + fromMin * 60_000;
  const lt = Math.min(dayEnd, localMidnight(req.to, tz) + (toMin + 1) * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const fmt = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  return { gte, lt, timed: true, fromTime: fmt(fromMin), toTime: fmt(toMin) };
}

type ScopeCtx = Pick<AuthContext, 'companyId' | 'dataScope' | 'branchIds' | 'objectIds'> & Pick<Partial<AuthContext>, 'shares' | 'isSuperAdmin' | 'permissions'>;

@Injectable()
export class ReportDataService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly addresses: AddressEnricher,
    @Optional() private readonly licences?: LicencePolicyService,
    @Optional() private readonly attendance?: AttendanceService,
  ) {}

  validate(req: ReportRequest): void {
    if (!isDayKey(req.from) || !isDayKey(req.to)) throw new BadRequestException('from and to must be dates (YYYY-MM-DD)');
    if (req.to < req.from) throw new BadRequestException('to must not be before from');
    if (req.from === req.to && (req.fromTime || req.toTime) && TIMED_REPORT_TYPES.includes(req.type) && minutesOf(req.toTime, 1439) < minutesOf(req.fromTime, 0)) {
      throw new BadRequestException('The end time must be after the start time');
    }
    if (daysBetween(req.from, req.to) >= REPORT_MAX_DAYS) throw new BadRequestException(`Range too long (max ${REPORT_MAX_DAYS} days)`);
    if (req.type === 'BATTERY_HEALTH' && daysBetween(req.from, req.to) >= BATTERY_REPORT_MAX_DAYS) throw new BadRequestException(`Choose at most ${BATTERY_REPORT_MAX_DAYS} days for battery health`);
  }

  /** Object ids covered by `scope` within the caller's data scope. */
  /** Approved / paid staff expense claims per person (rupees) for the payroll export. */
  private async approvedExpenses(companyId: string, objectIds: string[], from: string, to: string): Promise<Map<string, number>> {
    if (!objectIds.length) return new Map();
    const rows = await this.prisma.staffExpense.groupBy({ by: ['objectId'], where: { companyId, objectId: { in: objectIds }, day: { gte: from, lte: to }, status: { in: ['APPROVED', 'PAID'] } }, _sum: { amountPaise: true } });
    return new Map(rows.map((r) => [r.objectId, (r._sum.amountPaise ?? 0) / 100]));
  }

  async scopeObjects(ctx: ScopeCtx, scope: ReportScope): Promise<Map<string, ObjInfo>> {
    // Vehicles locked by an expired licence are left out of reports.
    const viewable = this.licences ? await this.licences.viewableWhere({ companyId: ctx.companyId, isSuperAdmin: (ctx as Partial<AuthContext>).isSuperAdmin ?? false }) : {};
    const rows = await this.prisma.trackedObject.findMany({
      where: { AND: [objectScopeWhere(ctx), viewable] },
      select: {
        id: true,
        name: true,
        plateNumber: true,
        branchId: true,
        branch: { select: { name: true } },
        groups: { select: { groupId: true } },
        type: true,
        vehicleType: true,
        speedLimitKph: true,
      },
    });
    const ids = new Set(
      intersectScope(
        rows.map((r) => ({ id: r.id, branchId: r.branchId, groupIds: r.groups.map((g) => g.groupId) })),
        scope,
      ),
    );
    const map = new Map<string, ObjInfo>();
    for (const r of rows) {
      if (ids.has(r.id)) {
        map.set(r.id, {
          name: r.name,
          plateNumber: r.plateNumber,
          branchId: r.branchId,
          branchName: r.branch?.name ?? null,
          type: r.type,
          vehicleType: r.vehicleType,
          speedLimitKph: r.speedLimitKph,
        });
      }
    }
    return map;
  }

  /** Builds a report section; rows with a location get their addresses filled (cache first, then a bounded number of lookups). */
  async generate(ctx: ScopeCtx, req: ReportRequest, maxRows = REPORT_JSON_MAX_ROWS): Promise<ReportData> {
    const shared = req.scope?.objectIds.map((id) => ctx.shares?.find((x) => x.objectId === id)).filter((x) => !!x) ?? [];
    const data = shared.length ? await this.buildShared(ctx, req, shared[0], maxRows) : await this.build(ctx, req, maxRows);
    await this.addresses.enrichReport(data.type, data.rows);
    if ((RAW_POSITION_REPORTS as readonly string[]).includes(req.type)) {
      const ids = shared.length ? [shared[0].objectId] : [...(await this.scopeObjects(ctx, req.scope ?? { branchIds: [], groupIds: [], objectIds: [] })).keys()];
      // The notice never breaks a report (an unreadable archive state just leaves it out).
      const archived = await this.archiveNotice(ids, req.from, req.to).catch(() => null);
      if (archived) data.archived = archived;
    }
    return data;
  }

  /**
   * History archiving: raw-point reports over days whose points are archived would show wrong (too small) totals, so
   * they carry a notice naming the days to restore. Null when no such day is in the period.
   */
  async archiveNotice(objectIds: string[], from: string, to: string): Promise<ReportArchiveNotice | null> {
    if (!objectIds.length || !isDayKey(from) || !isDayKey(to)) return null;
    const rows = await this.prisma.archivedDay.findMany({
      where: {
        objectId: { in: objectIds },
        day: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) },
        OR: [{ status: { in: ['ARCHIVED', 'RESTORING'] } }, { status: { in: ['CLAIMED', 'FAILED'] }, filePath: { not: null } }],
      },
      select: { objectId: true, day: true },
      orderBy: { day: 'asc' },
    });
    if (!rows.length) return null;
    const days = new Set(rows.map((r) => r.day.toISOString().slice(0, 10)));
    const first = rows[0].day.toISOString().slice(0, 10);
    const last = rows[rows.length - 1].day.toISOString().slice(0, 10);
    const objects = new Set(rows.map((r) => r.objectId)).size;
    return {
      days: days.size,
      objects,
      firstDay: first,
      lastDay: last,
      message: `Raw GPS points of ${days.size} day(s) between ${first} and ${last} (${objects} vehicle(s)) are archived, so this report is incomplete for those days. Restore them from History (or ask your administrator), then run the report again.`,
    };
  }

  /**
   * A shared vehicle's report: one vehicle at a time, its movement only, nothing from before the share. It runs as the
   * owner company narrowed to that vehicle, because the rows and the licence are the owner's; the viewer's name goes on it.
   */
  private async buildShared(ctx: ScopeCtx, req: ReportRequest, share: SharedVehicle, maxRows: number): Promise<ReportData> {
    this.validate(req);
    const scope = req.scope!;
    if (scope.objectIds.length !== 1 || scope.branchIds.length || scope.groupIds.length) throw new BadRequestException('Run a report for a shared vehicle on its own');
    const allowed = (SHARED_VEHICLE_REPORTS as readonly string[]).includes(req.type) || (req.type === 'ALERTS' && share.alertsOn);
    if (!allowed) throw new BadRequestException('This report is not available for a shared vehicle');
    const [viewer, owner] = await Promise.all([
      this.prisma.company.findUniqueOrThrow({ where: { id: ctx.companyId }, select: { name: true } }),
      this.prisma.company.findUniqueOrThrow({ where: { id: share.ownerCompanyId }, select: { timezone: true } }),
    ]);
    const tz = owner.timezone;
    // Reports by the day can't split a day: they begin the day after a share that began part-way through one.
    const firstDay = localDayKey(share.startAt, tz);
    const byDay = req.type === 'SUMMARY' || req.type === 'DISTANCE' || req.type === 'ENGINE_HOURS';
    const earliest = byDay && localMidnight(firstDay, tz) < share.startAt ? addDays(firstDay, 1) : firstDay;
    const owned: ScopeCtx = { companyId: share.ownerCompanyId, dataScope: 'ASSIGNED', branchIds: [], objectIds: [share.objectId], shares: [] };
    const none = earliest > req.to;
    const data = await this.build(
      none ? { ...owned, objectIds: [] } : owned,
      { ...req, from: none ? req.to : earliest > req.from ? earliest : req.from, scope: none ? { branchIds: [], groupIds: [], objectIds: [] } : scope },
      maxRows,
      share.startAt,
    );
    return { ...data, companyName: viewer.name };
  }

  private async build(ctx: ScopeCtx, req: ReportRequest, maxRows: number, notBefore = 0): Promise<ReportData> {
    this.validate(req);
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: ctx.companyId }, select: { name: true, timezone: true, settings: true, isPlatform: true } });
    const needs = REPORT_FEATURE[req.type];
    if (needs && !companyFeatures(company).includes(needs)) throw new ForbiddenException('This report is an add-on that is not switched on for this company. Ask VeeTrax support.');
    const tz = company.timezone;
    const objects = await this.scopeObjects(ctx, req.scope ?? { branchIds: [], groupIds: [], objectIds: [] });
    const ids = [...objects.keys()];
    const window = reportWindow(req, tz);
    const range = { gte: new Date(Math.max(window.gte, notBefore)), lt: new Date(window.lt) };
    const base = { type: req.type, from: req.from, to: req.to, ...(window.timed ? { fromTime: window.fromTime, toTime: window.toTime } : {}), companyName: company.name, tz };
    const empty: ReportData = { ...base, rows: [], totals: {}, truncated: false, totalRows: 0 };
    const name = (id: string) => objects.get(id)?.name ?? 'Unknown object';
    const byName = <T extends { objectId: string }>(a: T, b: T) => name(a.objectId).localeCompare(name(b.objectId));

    switch (req.type) {
      case 'SUMMARY': {
        const period: ReportPeriod = req.period ?? 'DAY';
        if (!ids.length) return { ...empty, period, totals: summaryTotals([]) };
        const days = await this.loadDays(ctx.companyId, objects, req);
        const all: SummaryReportRow[] = aggregateSummaries(days, period);
        return { ...base, period, rows: all.slice(0, maxRows), totals: summaryTotals(all), truncated: all.length > maxRows, totalRows: all.length };
      }

      case 'DISTANCE':
      case 'ENGINE_HOURS': {
        const period: ReportPeriod = req.period ?? 'DAY';
        if (!ids.length) return { ...empty, period, totals: {} };
        const all = aggregateSummaries(await this.loadDays(ctx.companyId, objects, req), period);
        const t = summaryTotals(all);
        const rows: (DistanceReportRow | EngineHoursReportRow)[] = all.map((r) =>
          req.type === 'DISTANCE'
            ? { objectId: r.objectId, objectName: r.objectName, plateNumber: r.plateNumber, branchName: r.branchName, period: r.period, distanceKm: r.distanceKm, tripCount: r.tripCount, runningSec: r.runningSec, offlineSec: r.offlineSec }
            : {
                objectId: r.objectId,
                objectName: r.objectName,
                plateNumber: r.plateNumber,
                branchName: r.branchName,
                period: r.period,
                engineSec: r.engineSec,
                runningSec: r.runningSec,
                idleSec: r.idleSec,
                idlePct: r.engineSec ? Math.round((r.idleSec / r.engineSec) * 1000) / 10 : 0,
                distanceKm: r.distanceKm,
              },
        );
        const totals: Record<string, number> =
          req.type === 'DISTANCE'
            ? { distanceKm: t.distanceKm, tripCount: t.tripCount, runningSec: t.runningSec, offlineSec: t.offlineSec, vehicles: t.vehicles }
            : { engineSec: t.engineSec, runningSec: t.runningSec, idleSec: t.idleSec, idlePct: t.engineSec ? Math.round((t.idleSec / t.engineSec) * 1000) / 10 : 0, distanceKm: t.distanceKm, vehicles: t.vehicles };
        return { ...base, period, rows: rows.slice(0, maxRows), totals, truncated: rows.length > maxRows, totalRows: rows.length };
      }

      case 'CONSOLIDATED':
      case 'POSITIONS':
      case 'OVERSPEED':
      case 'IGNITION':
      case 'CONTINUOUS_DRIVING':
      case 'EVENT_SUMMARY':
      case 'GEOFENCE_SUMMARY':
      case 'DEVICE_STATUS':
      case 'DRIVERS': {
        const q: QueryCtx = { prisma: this.prisma, companyId: ctx.companyId, objects, ids, range, maxRows, options: req.options ?? {} };
        const r =
          req.type === 'CONSOLIDATED'
            ? await consolidated(q, ids.length ? await this.loadDays(ctx.companyId, objects, req) : [], req)
            : req.type === 'POSITIONS'
              ? await positions(q, req)
              : req.type === 'OVERSPEED'
                ? await overspeed(q)
                : req.type === 'IGNITION'
                  ? await ignition(q)
                  : req.type === 'CONTINUOUS_DRIVING'
                    ? await continuousDrivingReport(q)
                    : req.type === 'EVENT_SUMMARY'
                      ? await eventSummary(q)
                      : req.type === 'GEOFENCE_SUMMARY'
                        ? await geofenceSummary(q)
                        : req.type === 'DRIVERS'
                          ? await driversReport(q)
                          : await deviceStatusReport(q, Date.now());
        return { ...base, rows: r.rows, totals: r.totals, truncated: r.totalRows > r.rows.length, totalRows: r.totalRows };
      }

      case 'DOCUMENTS': {
        // Status as of today (like the device status report); the date range is not used.
        const r = await documentsReport(this.prisma, ctx, objects, req.scope ?? { branchIds: [], groupIds: [], objectIds: [] }, localDayKey(Date.now(), tz), maxRows);
        return { ...base, rows: r.rows, totals: r.totals, truncated: r.totalRows > r.rows.length, totalRows: r.totalRows };
      }

      case 'FUEL': {
        const r = await fuelReport(this.prisma, ctx.companyId, objects, range, req.from, req.to, tz, maxRows);
        return { ...base, rows: r.rows, totals: r.totals, truncated: r.totalRows > r.rows.length, totalRows: r.totalRows };
      }

      case 'FUEL_EVENTS': {
        const r = await fuelEventsReport(this.prisma, ctx.companyId, objects, range, maxRows);
        return { ...base, rows: r.rows, totals: r.totals, truncated: r.totalRows > r.rows.length, totalRows: r.totalRows };
      }

      case 'IDLE_COST': {
        const period: ReportPeriod = req.period ?? 'DAY';
        if (!ids.length) return { ...empty, period, totals: {} };
        const [days, prices] = await Promise.all([this.loadDays(ctx.companyId, objects, req), latestFuelPrices(this.prisma, ctx.companyId, ids, range.lt)]);
        const r = idleCostRows(days, period, objects, prices, req.options ?? {});
        return { ...base, period, rows: r.rows.slice(0, maxRows), totals: r.totals, truncated: r.rows.length > maxRows, totalRows: r.rows.length };
      }

      case 'VISIT_LOG': {
        const min = req.options?.minDurationMin ? req.options.minDurationMin * 60 : undefined;
        const r = await visitLogReport(this.prisma, objects, range, maxRows, min);
        return { ...base, rows: r.rows, totals: r.totals, truncated: r.totalRows > r.rows.length, totalRows: r.totalRows };
      }

      case 'TRAVEL_CLAIM': {
        // Personal outings come from attendance (when it is on): trips that started during one are not claimed.
        const att = this.attendance && ids.length ? await this.attendance.reportRows(ctx as AuthContext, req.from, req.to, new Set(ids)).catch(() => []) : [];
        const r = await travelClaimReport(this.prisma, objects, range, tz, req.options?.ratePerKm ?? 0, personalWindows(att, Date.now()), maxRows);
        return { ...base, rows: r.rows, totals: r.totals, truncated: r.totalRows > r.rows.length, totalRows: r.totalRows };
      }

      case 'BATTERY_HEALTH': {
        const r = await batteryHealthReport(this.prisma, objects, range, tz, maxRows);
        return { ...base, rows: r.rows, totals: r.totals, truncated: r.totalRows > r.rows.length, totalRows: r.totalRows };
      }

      case 'MILEAGE': {
        const r = await mileageReport(this.prisma, objects, range, maxRows);
        return { ...base, rows: r.rows, totals: r.totals, truncated: r.totalRows > r.rows.length, totalRows: r.totalRows };
      }

      case 'AC_DOOR': {
        const r = await ioSessionsReport(this.prisma, ctx.companyId, objects, range, maxRows, Date.now());
        return { ...base, rows: r.rows, totals: r.totals, truncated: r.totalRows > r.rows.length, totalRows: r.totalRows };
      }

      case 'AC_DOOR_DAILY': {
        const r = await ioDailyReport(this.prisma, ctx.companyId, objects, range, req.from, req.to, tz, maxRows, Date.now());
        return { ...base, rows: r.rows, totals: r.totals, truncated: r.totalRows > r.rows.length, totalRows: r.totalRows };
      }

      case 'ATTENDANCE_DAILY':
      case 'ATTENDANCE_SUMMARY':
      case 'ATTENDANCE_PAYROLL':
      case 'ATTENDANCE_OUTINGS':
      case 'ATTENDANCE_CORRECTIONS': {
        // Holds people's hours and locations: the reports permission alone is not enough.
        if (!this.attendance || !(ctx.isSuperAdmin || ctx.permissions?.attendance?.includes('view'))) throw new ForbiddenException('You do not have access to attendance');
        const full = ctx as AuthContext;
        const r =
          req.type === 'ATTENDANCE_CORRECTIONS'
            ? await attendanceCorrectionsReport(this.prisma, ctx.companyId, objects, req.from, req.to, maxRows)
            : req.type === 'ATTENDANCE_OUTINGS'
              ? await attendanceOutingsReport(this.prisma, await this.attendance.reportRows(full, req.from, req.to, new Set(ids)), objects, maxRows)
              : req.type === 'ATTENDANCE_PAYROLL'
                ? attendancePayrollReport(await this.attendance.reportRows(full, req.from, req.to, new Set(ids)), objects, req.from, req.to, maxRows, await this.approvedExpenses(ctx.companyId, ids, req.from, req.to))
                : req.type === 'ATTENDANCE_SUMMARY'
                ? attendanceSummaryReport(await this.attendance.reportRows(full, req.from, req.to, new Set(ids)), objects, maxRows)
                : attendanceDailyReport(await this.attendance.reportRows(full, req.from, req.to, new Set(ids)), objects, maxRows);
        return { ...base, rows: r.rows, totals: r.totals, truncated: r.totalRows > r.rows.length, totalRows: r.totalRows };
      }

      case 'TRIP_PERFORMANCE':
      case 'PLANNED_TRIPS': {
        // Like attendance: the reports permission alone is not enough, the caller must see planned trips.
        if (!(ctx.isSuperAdmin || ctx.permissions?.plannedTrips?.includes('view'))) throw new ForbiddenException('You do not have access to planned trips');
        if (req.type === 'PLANNED_TRIPS') {
          const r = await plannedTripsReport(this.prisma, ctx.companyId, objects, range, maxRows);
          return { ...base, rows: r.rows, totals: r.totals, truncated: r.totalRows > r.rows.length, totalRows: r.totalRows };
        }
        const groupBy = req.options?.groupBy ?? 'ROUTE';
        const r = await tripPerformanceReport(this.prisma, ctx.companyId, objects, range, groupBy, maxRows);
        return { ...base, groupBy, rows: r.rows, totals: r.totals, truncated: r.totalRows > r.rows.length, totalRows: r.totalRows };
      }

      case 'POI_VISITS': {
        const r = await poiVisitsReport(this.prisma, ctx, objects, range, maxRows);
        return { ...base, rows: r.rows, totals: r.totals, truncated: r.totalRows > r.rows.length, totalRows: r.totalRows };
      }

      case 'HALT': {
        // Long stoppages: parked (engine off) for at least `minDurationMin` (default 30 min).
        if (!ids.length) return { ...empty, totals: { count: 0, durationSec: 0 } };
        const minSec = Math.max(1, req.options?.minDurationMin ?? 30) * 60;
        const where: Prisma.StopWhereInput = { companyId: ctx.companyId, objectId: { in: ids }, startTime: range, ignitionOn: false, durationSec: { gte: minSec } };
        const [rows, agg] = await Promise.all([
          this.prisma.stop.findMany({ where, orderBy: { startTime: 'asc' }, take: maxRows }),
          this.prisma.stop.aggregate({ where, _count: true, _sum: { durationSec: true } }),
        ]);
        const dtos: StopDto[] = rows.map((s) => stopDto(s, { name: name(s.objectId) })).sort(byName);
        await attachPoiNames(this.prisma, ctx, dtos);
        return { ...base, rows: dtos, totals: { count: agg._count, durationSec: agg._sum.durationSec ?? 0 }, truncated: agg._count > rows.length, totalRows: agg._count };
      }

      case 'TRIPS': {
        if (!ids.length) return { ...empty, totals: { count: 0, distanceKm: 0, durationSec: 0, idleSec: 0, maxSpeedKph: 0 } };
        const where: Prisma.TripWhereInput = { companyId: ctx.companyId, objectId: { in: ids }, startTime: range };
        const [rows, agg] = await Promise.all([
          this.prisma.trip.findMany({ where, orderBy: { startTime: 'asc' }, take: maxRows }),
          this.prisma.trip.aggregate({ where, _count: true, _sum: { distanceKm: true, durationSec: true, idleSec: true }, _max: { maxSpeedKph: true } }),
        ]);
        const dtos: TripDto[] = rows.map((t) => tripDto(t, { name: name(t.objectId) })).sort(byName);
        return {
          ...base,
          rows: dtos,
          totals: {
            count: agg._count,
            distanceKm: round3(agg._sum.distanceKm ?? 0),
            durationSec: agg._sum.durationSec ?? 0,
            idleSec: agg._sum.idleSec ?? 0,
            maxSpeedKph: agg._max.maxSpeedKph ?? 0,
          },
          truncated: agg._count > rows.length,
          totalRows: agg._count,
        };
      }

      case 'STOPS':
      case 'IDLE': {
        if (!ids.length) return { ...empty, totals: { count: 0, durationSec: 0 } };
        const where: Prisma.StopWhereInput = {
          companyId: ctx.companyId,
          objectId: { in: ids },
          startTime: range,
          ...(req.type === 'IDLE' ? { ignitionOn: true } : {}),
          ...(req.options?.minDurationMin ? { durationSec: { gte: req.options.minDurationMin * 60 } } : {}),
        };
        const [rows, agg] = await Promise.all([
          this.prisma.stop.findMany({ where, orderBy: { startTime: 'asc' }, take: maxRows }),
          this.prisma.stop.aggregate({ where, _count: true, _sum: { durationSec: true } }),
        ]);
        const dtos: StopDto[] = rows.map((s) => stopDto(s, { name: name(s.objectId) })).sort(byName);
        await attachPoiNames(this.prisma, ctx, dtos);
        return {
          ...base,
          rows: dtos,
          totals: { count: agg._count, durationSec: agg._sum.durationSec ?? 0 },
          truncated: agg._count > rows.length,
          totalRows: agg._count,
        };
      }

      case 'TRIP_SAFETY': {
        const zero = { count: 0, violations: 0, distanceKm: 0, safeTrips: 0 };
        if (!ids.length) return { ...empty, totals: zero };
        const types = tripSafetyTypes(req.options?.alertTypes);
        const where: Prisma.TripWhereInput = { companyId: ctx.companyId, objectId: { in: ids }, startTime: range };
        const [trips, tripCount] = await Promise.all([this.prisma.trip.findMany({ where, orderBy: { startTime: 'asc' }, take: maxRows }), this.prisma.trip.count({ where })]);
        if (!trips.length) return { ...empty, totals: zero };
        const objectIds = [...new Set(trips.map((t) => t.objectId))];
        const first = trips[0].startTime;
        const last = new Date(Math.max(...trips.map((t) => t.endTime.getTime())));
        const [alerts, assignments] = await Promise.all([
          this.prisma.alert.findMany({
            where: { companyId: ctx.companyId, objectId: { in: objectIds }, type: { in: types }, occurredAt: { gte: first, lte: last } },
            select: { id: true, objectId: true, type: true, occurredAt: true, lat: true, lng: true, address: true, data: true },
            orderBy: { occurredAt: 'asc' },
            take: 50_000,
          }),
          this.prisma.driverAssignment.findMany({
            where: { objectId: { in: objectIds }, fromTime: { lte: last }, OR: [{ toTime: null }, { toTime: { gt: first } }] },
            select: { objectId: true, fromTime: true, toTime: true, driver: { select: { name: true } } },
          }),
        ]);
        const evidence = alerts.length
          ? await this.prisma.driverEvent.findMany({ where: { alertId: { in: alerts.map((a) => a.id) } }, select: { id: true, alertId: true, media: { where: { kind: 'VIDEO' }, select: { id: true }, take: 1 } } })
          : [];
        const rows = tripSafetyRows(
          trips.map((t) => ({ ...tripDto(t, { name: name(t.objectId) }), plateNumber: objects.get(t.objectId)?.plateNumber ?? null })),
          alerts.map((a) => ({ ...a, objectId: a.objectId as string })),
          evidence.map((e) => ({ id: e.id, alertId: e.alertId, hasClip: e.media.length > 0 })),
          assignments.map((d) => ({ objectId: d.objectId, fromTime: d.fromTime, toTime: d.toTime, driverName: d.driver.name })),
          types,
        ).sort(byName);
        // Occurrence addresses: stored on the alert when known, else looked up (bounded).
        await this.addresses.enrich(rows.flatMap((r) => r.occurrences), [pointField()], { budget: 40 });
        const totals: Record<string, number> = { ...zero, count: tripCount };
        for (const r of rows) {
          totals.violations += r.total;
          totals.distanceKm = round3(totals.distanceKm + r.distanceKm);
          if (r.total === 0) totals.safeTrips += 1;
          for (const [type, n] of Object.entries(r.counts)) totals[type] = (totals[type] ?? 0) + (n ?? 0);
        }
        return { ...base, rows, totals, truncated: tripCount > trips.length, totalRows: tripCount };
      }
      case 'ALERTS': {
        const zero = { count: 0, INFO: 0, WARNING: 0, CRITICAL: 0 };
        if (!ids.length) return { ...empty, totals: zero };
        const where: Prisma.AlertWhereInput = { companyId: ctx.companyId, objectId: { in: ids }, occurredAt: range, ...alertTypeFilter(req.options ?? {}) };
        const [rows, bySeverity] = await Promise.all([
          this.prisma.alert.findMany({ where, orderBy: { occurredAt: 'asc' }, take: maxRows }),
          this.prisma.alert.groupBy({ by: ['severity'], where, _count: true }),
        ]);
        const totals: Record<string, number> = { ...zero };
        for (const g of bySeverity) {
          totals[g.severity] = g._count;
          totals.count += g._count;
        }
        const geofenceIds = [...new Set(rows.map((r) => r.geofenceId).filter((id): id is string => !!id))];
        const userIds = [...new Set(rows.map((r) => r.ackById).filter((id): id is string => !!id))];
        const [geofences, users] = await Promise.all([
          geofenceIds.length ? this.prisma.geofence.findMany({ where: { id: { in: geofenceIds } }, select: { id: true, name: true } }) : [],
          userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
        ]);
        const names = {
          objects: new Map([...objects].map(([id, o]) => [id, { name: o.name, plateNumber: o.plateNumber, branchId: o.branchId }])),
          geofences: new Map(geofences.map((g) => [g.id, g.name])),
          users: new Map(users.map((u) => [u.id, u.name])),
        };
        const dtos: AlertDto[] = rows.map((r) => toAlertDto(r, names));
        return { ...base, rows: dtos, totals, truncated: totals.count > rows.length, totalRows: totals.count };
      }

      case 'GEOFENCE_DISTANCE': {
        if (daysBetween(req.from, req.to) >= GEOFENCE_DISTANCE_MAX_DAYS) throw new BadRequestException(`Choose at most ${GEOFENCE_DISTANCE_MAX_DAYS} days for this report`);
        const pq = await this.prisma.pointQualitySettings.findUnique({ where: { id: 'default' }, select: { enabled: true, useInReports: true } });
        const skip = skipFlags((pq?.enabled ?? true) && (pq?.useInReports ?? false));
        const r = await geofenceDistanceReport({ prisma: this.prisma, companyId: ctx.companyId, objects, ids, range, maxRows, options: req.options ?? {} }, skip, Date.now());
        return { ...base, ...r, truncated: r.totalRows > r.rows.length };
      }

      case 'GEOFENCE_VISITS': {
        if (!ids.length) return { ...empty, totals: { count: 0, durationSec: 0 } };
        const where: Prisma.GeofenceVisitWhereInput = { companyId: ctx.companyId, objectId: { in: ids }, enterTime: range };
        const [rows, count] = await Promise.all([
          this.prisma.geofenceVisit.findMany({ where, orderBy: { enterTime: 'asc' }, take: maxRows }),
          this.prisma.geofenceVisit.count({ where }),
        ]);
        const geofences = await this.prisma.geofence.findMany({
          where: { id: { in: [...new Set(rows.map((r) => r.geofenceId))] } },
          select: { id: true, name: true },
        });
        const gName = new Map(geofences.map((g) => [g.id, g.name]));
        const dtos: GeofenceVisitDto[] = rows
          .map((v) => ({
            objectId: v.objectId,
            objectName: name(v.objectId),
            geofenceId: v.geofenceId,
            geofenceName: gName.get(v.geofenceId) ?? 'Deleted geofence',
            enterTime: v.enterTime.toISOString(),
            exitTime: v.exitTime?.toISOString() ?? null,
            durationSec: v.durationSec ?? (v.exitTime ? Math.round((v.exitTime.getTime() - v.enterTime.getTime()) / 1000) : null),
          }))
          .sort(byName);
        const sum = await this.prisma.$queryRaw<{ s: number | null }[]>`
          SELECT sum(coalesce("durationSec", extract(epoch from ("exitTime" - "enterTime"))::int))::float8 AS s
          FROM "GeofenceVisit"
          WHERE "companyId" = ${ctx.companyId}::uuid AND "objectId" = ANY(${ids}::uuid[])
            AND "enterTime" >= ${range.gte} AND "enterTime" < ${range.lt}`;
        return { ...base, rows: dtos, totals: { count, durationSec: Math.round(sum[0]?.s ?? 0) }, truncated: count > rows.length, totalRows: count };
      }
    }
    throw new BadRequestException(`Unknown report type ${(req as { type: ReportType }).type}`);
  }

  /** Daily summaries of the vehicles in `objects` for the request's days, with vehicle names attached. */
  private async loadDays(companyId: string, objects: Map<string, ObjInfo>, req: ReportRequest): Promise<DailySummaryDto[]> {
    const rows = await this.prisma.dailySummary.findMany({
      where: { companyId, objectId: { in: [...objects.keys()] }, day: { gte: dayDate(req.from), lte: dayDate(req.to) } },
      orderBy: [{ objectId: 'asc' }, { day: 'asc' }],
    });
    return rows.map((r) => {
      const o = objects.get(r.objectId);
      return {
        objectId: r.objectId,
        objectName: o?.name ?? 'Unknown object',
        plateNumber: o?.plateNumber ?? null,
        branchName: o?.branchName ?? null,
        day: r.day.toISOString().slice(0, 10),
        distanceKm: r.distanceKm,
        runningSec: r.runningSec,
        idleSec: r.idleSec,
        stopSec: r.stopSec,
        offlineSec: r.offlineSec,
        overspeedSec: r.overspeedSec,
        overspeedCount: r.overspeedCount,
        tripCount: r.tripCount,
        maxSpeedKph: r.maxSpeedKph,
        avgSpeedKph: r.avgSpeedKph,
        engineSec: r.engineSec,
        firstStart: r.firstStart?.toISOString() ?? null,
        lastStop: r.lastStop?.toISOString() ?? null,
      };
    });
  }
}

/** DailySummary.day is a DATE column: Prisma maps it to UTC midnight. */
function dayDate(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;
