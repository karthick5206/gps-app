import {
  ALERT_TYPE_MAP,
  BATTERY_STATUS_META,
  VISIT_OUTCOME_LABELS,
  type VisitOutcome,
  batteryReasons,
  type BatteryHealthReportRow,
  type BatteryStatus,
  type AlertDto,
  type GeofenceVisitDto,
  type ReportType,
  type StopDto,
  type SummaryReportRow,
  type TripDto,
  type TripPerformanceGroupBy,
  TRIP_SAFETY_TYPES,
  type TripSafetyType,
  utilisationPct,
} from '@veetracer/shared';
import type { LucideIcon } from 'lucide-react';
import {
  ActivityIcon,
  BatteryMediumIcon,
  BriefcaseIcon,
  CarFrontIcon,
  IndianRupeeIcon,
  BellIcon,
  CalendarCheckIcon,
  CalendarClockIcon,
  CirclePauseIcon,
  ClockIcon,
  CoffeeIcon,
  FileCheck2Icon,
  DoorOpenIcon,
  DropletOffIcon,
  FuelIcon,
  NotebookPenIcon,
  GaugeIcon,
  HexagonIcon,
  IdCardIcon,
  LayersIcon,
  MapIcon,
  ListChecksIcon,
  MapPinIcon,
  MapPinnedIcon,
  ParkingSquareIcon,
  PowerIcon,
  RouteIcon,
  RulerIcon,
  ShapesIcon,
  ShieldAlertIcon,
  SigmaIcon,
  SnowflakeIcon,
  TimerIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '@/features/auth/auth-context';
import { humanize } from '@/lib/format';
import { i18n } from '@/lib/i18n';
import { historyLink } from '@/features/history/time-range';
import { formatHm, periodLabel } from './report-format';
import { formatReportTime } from './report-time';
import { TripSafetyDetails } from './TripSafetyDetails';

export type Row = Record<string, unknown>;
type Total = 'sum' | 'max';

export interface ReportColumn {
  id: string;
  header: string;
  /** Sort key (and CSV-like raw value). */
  value: (row: Row) => string | number | null;
  render?: (row: Row) => ReactNode;
  numeric?: boolean;
  /** How the totals row is filled when the API doesn't return `totals[id]`. */
  total?: Total;
  /** Formats numeric values (cells and totals). */
  format?: (v: number) => string;
  className?: string;
  /** A timestamp shown in the company time zone; the header gets the zone label, e.g. "Start (IST)". */
  zoned?: boolean;
}

/** History window for a row (RP-3 "Play in History"); null when the row can't be shown there. */
export type DrillWindow = (row: Row) => { objectId: string; from: string; to: string } | null;

export interface ReportTypeDef {
  type: ReportType;
  category: ReportCategory;
  label: string;
  description: string;
  icon: LucideIcon;
  columns: ReportColumn[];
  drill?: DrillWindow;
}

const MIN = 60_000;
const isoAt = (ms: number) => new Date(ms).toISOString();
/** Row window [fromKey, toKey] padded by `padMin`; a missing end (ongoing) uses start + `openMin`. */
const windowOf =
  (fromKey: string, toKey: string | null, padMin = 0, openMin = 30): DrillWindow =>
  (r) => {
    const objectId = r.objectId as string | undefined;
    const start = Date.parse((r[fromKey] as string) ?? '');
    if (!objectId || !Number.isFinite(start)) return null;
    const endRaw = toKey ? Date.parse((r[toKey] as string) ?? '') : Number.NaN;
    const end = Number.isFinite(endRaw) && endRaw > start ? endRaw : start + openMin * MIN;
    return { objectId, from: isoAt(start - padMin * MIN), to: isoAt(end + padMin * MIN) };
  };

/** Opens the trip on the History map in a new tab (the report stays open). */
function GeofenceHistoryLink({ row }: { row: Row }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  if (!can('history')) return null;
  const to = historyLink(row.objectId as string, row.outTime as string, row.untilTime as string);
  if (!to) return null;
  return (
    <Link to={to} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-primary underline-offset-2 hover:underline">
      <MapIcon className="size-3.5" /> {t('View on map')}
    </Link>
  );
}

const km = (v: number) => v.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const int = (v: number) => Math.round(v).toLocaleString();
const str = (k: string) => (r: Row) => (r[k] as string | null | undefined) ?? null;
const num = (k: string) => (r: Row) => (typeof r[k] === 'number' ? (r[k] as number) : null);
const time = (k: string) => (r: Row) => {
  const v = r[k] as string | null | undefined;
  return v ? Date.parse(v) : null;
};
/** Timestamp in the company time zone (the zone of the report period and the exports). */
const timeCell = (k: string) => (r: Row) => <span className="tabular-nums">{formatReportTime(r[k] as string | null)}</span>;
const text = (k: string, cls = 'block max-w-72 truncate') => (r: Row) => {
  const v = r[k] as string | null | undefined;
  return v ? (
    <span className={cls} title={v}>
      {v}
    </span>
  ) : (
    <span className="text-muted-foreground">—</span>
  );
};

/** Address, else "lat, lng" (addresses are filled when the report runs, as far as the lookup budget allows). */
const place = (addr: string, lat: string, lng: string) => (r: Row) => {
  const a = r[addr] as string | null | undefined;
  if (a) return a;
  return typeof r[lat] === 'number' && typeof r[lng] === 'number' ? `${(r[lat] as number).toFixed(5)}, ${(r[lng] as number).toFixed(5)}` : null;
};
const placeCell = (addr: string, lat: string, lng: string) => (r: Row) => {
  const v = place(addr, lat, lng)(r);
  if (!v) return <span className="text-muted-foreground">—</span>;
  return r[addr] ? (
    <span className="block max-w-72 truncate" title={v}>
      {v}
    </span>
  ) : (
    <span className="font-mono text-xs text-muted-foreground">{v}</span>
  );
};

const duration = (id: string, header: string, total: Total | undefined = 'sum'): ReportColumn => ({
  id,
  header,
  value: num(id),
  numeric: true,
  total,
  format: formatHm,
});

const vehicle: ReportColumn = {
  id: 'objectName',
  header: 'Vehicle',
  value: str('objectName'),
  render: (r) => <span className="font-medium">{r.objectName as string}</span>,
};

const SUMMARY: ReportColumn[] = [
  vehicle,
  { id: 'plateNumber', header: 'Plate', value: str('plateNumber'), render: text('plateNumber') },
  { id: 'branchName', header: 'Branch', value: str('branchName'), render: text('branchName') },
  { id: 'period', header: 'Period', value: str('period'), render: (r) => <span className="tabular-nums">{periodLabel(r.period as string)}</span> },
  { id: 'distanceKm', header: 'Distance (km)', value: num('distanceKm'), numeric: true, total: 'sum', format: km },
  duration('runningSec', 'Running'),
  duration('idleSec', 'Idle'),
  duration('stopSec', 'Stopped'),
  duration('offlineSec', 'Offline'),
  duration('engineSec', 'Engine'),
  {
    id: 'utilisation',
    header: 'Utilisation',
    value: (r) => utilisationPct(r as Partial<SummaryReportRow>),
    numeric: true,
    render: (r) => <UtilisationCell pct={utilisationPct(r as Partial<SummaryReportRow>)} />,
  },
  { id: 'tripCount', header: 'Trips', value: num('tripCount'), numeric: true, total: 'sum', format: int },
  { id: 'maxSpeedKph', header: 'Max (km/h)', value: num('maxSpeedKph'), numeric: true, total: 'max', format: int },
  { id: 'avgSpeedKph', header: 'Avg (km/h)', value: num('avgSpeedKph'), numeric: true, format: int },
  { id: 'overspeedCount', header: 'Overspeed', value: num('overspeedCount'), numeric: true, total: 'sum', format: int },
  { id: 'firstStart', header: 'First start', zoned: true, value: time('firstStart'), render: timeCell('firstStart') },
  { id: 'lastStop', header: 'Last stop', zoned: true, value: time('lastStop'), render: timeCell('lastStop') },
];

const TRIPS: ReportColumn[] = [
  vehicle,
  { id: 'startTime', header: 'Start', zoned: true, value: time('startTime'), render: timeCell('startTime') },
  { id: 'endTime', header: 'End', zoned: true, value: time('endTime'), render: timeCell('endTime') },
  duration('durationSec', 'Duration'),
  duration('idleSec', 'Idle'),
  { id: 'startAddress', header: 'From', value: place('startAddress', 'startLat', 'startLng'), render: placeCell('startAddress', 'startLat', 'startLng') },
  { id: 'endAddress', header: 'To', value: place('endAddress', 'endLat', 'endLng'), render: placeCell('endAddress', 'endLat', 'endLng') },
  { id: 'distanceKm', header: 'Distance (km)', value: num('distanceKm'), numeric: true, total: 'sum', format: km },
  { id: 'maxSpeedKph', header: 'Max (km/h)', value: num('maxSpeedKph'), numeric: true, total: 'max', format: int },
  { id: 'avgSpeedKph', header: 'Avg (km/h)', value: num('avgSpeedKph'), numeric: true, format: int },
];

/** Short headers of the violation count columns (TRIP_SAFETY_TYPES order). */
const TRIP_SAFETY_HEADERS: Record<TripSafetyType, string> = {
  SEATBELT_OFF: 'Seat belt',
  DRIVER_PHONE: 'Phone',
  DRIVER_FATIGUE: 'Fatigue',
  DRIVER_DISTRACTED: 'Distracted',
  DRIVER_SMOKING: 'Smoking',
  DRIVER_ABSENT: 'No driver',
  FORWARD_COLLISION_WARNING: 'Collision warning',
  LANE_DEPARTURE: 'Lane departure',
  TAILGATING: 'Too close',
  BLIND_SPOT: 'Blind spot',
  OVERSPEED: 'Overspeed',
  HARSH_BRAKING: 'Harsh braking',
  HARSH_ACCELERATION: 'Harsh accel.',
  HARSH_CORNERING: 'Harsh turn',
  SOS: 'SOS',
  CRASH: 'Crash',
};
const countOf = (type: TripSafetyType) => (r: Row) => ((r.counts as Record<string, number> | undefined)?.[type] ?? 0);
const scoreTone = (v: number) => (v >= 90 ? 'text-emerald-600' : v >= 70 ? 'text-amber-600' : 'text-destructive');

const TRIP_SAFETY: ReportColumn[] = [
  vehicle,
  { id: 'driverName', header: 'Driver', value: (r) => (r.driverName as string | null) ?? null, render: text('driverName') },
  { id: 'startTime', header: 'Start', zoned: true, value: time('startTime'), render: timeCell('startTime') },
  { id: 'endTime', header: 'End', zoned: true, value: time('endTime'), render: timeCell('endTime') },
  { id: 'distanceKm', header: 'Distance (km)', value: num('distanceKm'), numeric: true, total: 'sum', format: km },
  { id: 'startAddress', header: 'From', value: place('startAddress', 'startLat', 'startLng'), render: placeCell('startAddress', 'startLat', 'startLng') },
  { id: 'endAddress', header: 'To', value: place('endAddress', 'endLat', 'endLng'), render: placeCell('endAddress', 'endLat', 'endLng') },
  ...TRIP_SAFETY_TYPES.map(
    (type): ReportColumn => ({
      id: type,
      header: TRIP_SAFETY_HEADERS[type],
      value: countOf(type),
      numeric: true,
      total: 'sum',
      format: int,
      render: (r) => {
        const n = countOf(type)(r);
        return n ? <span className="font-semibold text-destructive tabular-nums">{n}</span> : <span className="text-muted-foreground tabular-nums">0</span>;
      },
    }),
  ),
  { id: 'violations', header: 'Violations', value: num('total'), numeric: true, total: 'sum', format: int },
  {
    id: 'score',
    header: 'Score',
    value: num('score'),
    numeric: true,
    render: (r) => (typeof r.score === 'number' ? <span className={`font-semibold tabular-nums ${scoreTone(r.score)}`}>{r.score}</span> : null),
  },
  { id: 'occurrences', header: 'Where & when', value: num('total'), render: (r) => <TripSafetyDetails row={r} /> },
];

const STOPS: ReportColumn[] = [
  vehicle,
  { id: 'startTime', header: 'Start', zoned: true, value: time('startTime'), render: timeCell('startTime') },
  { id: 'endTime', header: 'End', zoned: true, value: time('endTime'), render: timeCell('endTime') },
  duration('durationSec', 'Duration'),
  {
    id: 'ignitionOn',
    header: 'Type',
    value: (r) => (r.ignitionOn ? 'Idle' : 'Parked'),
    render: (r) => <Badge variant={r.ignitionOn ? 'warning' : 'secondary'}>{r.ignitionOn ? i18n.t('Idle') : i18n.t('Parked')}</Badge>,
  },
  { id: 'poiName', header: 'POI', value: str('poiName'), render: text('poiName', 'block max-w-56 truncate') },
  { id: 'address', header: 'Location', value: place('address', 'lat', 'lng'), render: placeCell('address', 'lat', 'lng') },
];

/** Alert type label in the current language (the sort value stays English). */
const alertTypeLabel = (r: Row) => {
  const label = ALERT_TYPE_MAP[r.type as AlertDto['type']]?.label;
  return label ? i18n.t(label) : (r.type as string);
};

const SEVERITY_VARIANT = { INFO: 'secondary', WARNING: 'warning', CRITICAL: 'destructive' } as const;

const ALERTS: ReportColumn[] = [
  { id: 'occurredAt', header: 'Time', zoned: true, value: time('occurredAt'), render: timeCell('occurredAt') },
  vehicle,
  { id: 'type', header: 'Type', value: (r) => ALERT_TYPE_MAP[r.type as AlertDto['type']]?.label ?? (r.type as string), render: (r) => alertTypeLabel(r) },
  {
    id: 'severity',
    header: 'Severity',
    value: (r) => ['INFO', 'WARNING', 'CRITICAL'].indexOf(r.severity as string),
    render: (r) => <Badge variant={SEVERITY_VARIANT[r.severity as AlertDto['severity']] ?? 'secondary'}>{i18n.t(humanize(r.severity as string))}</Badge>,
  },
  { id: 'message', header: 'Message', value: str('message'), render: text('message', 'block max-w-96 truncate') },
  { id: 'address', header: 'Location', value: place('address', 'lat', 'lng'), render: placeCell('address', 'lat', 'lng') },
  { id: 'status', header: 'Status', value: str('status'), render: (r) => i18n.t(humanize(r.status as string)) },
];

const GEOFENCE_VISITS: ReportColumn[] = [
  vehicle,
  { id: 'geofenceName', header: 'Geofence', value: str('geofenceName') },
  { id: 'enterTime', header: 'Entered', zoned: true, value: time('enterTime'), render: timeCell('enterTime') },
  { id: 'exitTime', header: 'Exited', zoned: true, value: time('exitTime'), render: (r) => (r.exitTime ? timeCell('exitTime')(r) : <Badge variant="default">{i18n.t('Inside')}</Badge>) },
  duration('durationSec', 'Duration'),
];

const POI_VISITS: ReportColumn[] = [
  vehicle,
  { id: 'poiName', header: 'POI', value: str('poiName'), render: (r) => <span className="font-medium">{r.poiName as string}</span> },
  { id: 'category', header: 'Category', value: str('category'), render: (r) => i18n.t(humanize(r.category as string)) },
  { id: 'arrival', header: 'Arrival', zoned: true, value: time('arrival'), render: timeCell('arrival') },
  { id: 'departure', header: 'Departure', zoned: true, value: time('departure'), render: timeCell('departure') },
  duration('durationSec', 'Duration'),
  { id: 'distanceM', header: 'Distance (m)', value: num('distanceM'), numeric: true, format: int },
  {
    id: 'ignitionOn',
    header: 'Engine',
    value: (r) => (r.ignitionOn ? 'On' : 'Off'),
    render: (r) => <Badge variant={r.ignitionOn ? 'warning' : 'secondary'}>{r.ignitionOn ? i18n.t('On') : i18n.t('Off')}</Badge>,
  },
  { id: 'address', header: 'Location', value: place('address', 'lat', 'lng'), render: placeCell('address', 'lat', 'lng') },
];

const plate: ReportColumn = { id: 'plateNumber', header: 'Plate', value: str('plateNumber'), render: text('plateNumber') };
const branch: ReportColumn = { id: 'branchName', header: 'Branch', value: str('branchName'), render: text('branchName') };
const periodCol: ReportColumn = { id: 'period', header: 'Period', value: str('period'), render: (r) => <span className="tabular-nums">{periodLabel(r.period as string)}</span> };
const kmCol = (id = 'distanceKm', total: Total | undefined = 'sum'): ReportColumn => ({ id, header: 'Distance (km)', value: num(id), numeric: true, total, format: km });
const count = (id: string, header: string, total: Total | undefined = 'sum'): ReportColumn => ({ id, header, value: num(id), numeric: true, total, format: int });
const coords = (lat: string, lng: string) => (r: Row) =>
  typeof r[lat] === 'number' && typeof r[lng] === 'number' ? (
    <span className="font-mono text-xs text-muted-foreground">
      {(r[lat] as number).toFixed(5)}, {(r[lng] as number).toFixed(5)}
    </span>
  ) : (
    <span className="text-muted-foreground">—</span>
  );
const coordValue = (lat: string, lng: string) => (r: Row) => (typeof r[lat] === 'number' ? `${r[lat]},${r[lng]}` : null);
const optNum = (id: string, header: string, digits = 1): ReportColumn => ({
  id,
  header,
  value: num(id),
  numeric: true,
  format: (v) => v.toLocaleString(undefined, { maximumFractionDigits: digits }),
});

const CONSOLIDATED: ReportColumn[] = [
  vehicle,
  plate,
  branch,
  count('activeDays', 'Active days'),
  kmCol(),
  duration('runningSec', 'Running'),
  duration('idleSec', 'Idle'),
  duration('stopSec', 'Stopped'),
  duration('engineSec', 'Engine'),
  count('tripCount', 'Trips'),
  count('maxSpeedKph', 'Max (km/h)', 'max'),
  count('avgSpeedKph', 'Avg (km/h)', undefined),
  count('overspeedCount', 'Overspeed'),
  count('alertCount', 'Alerts'),
  count('criticalAlertCount', 'Critical'),
  count('geofenceVisits', 'Geofence visits'),
  { id: 'firstStart', header: 'First start', zoned: true, value: time('firstStart'), render: timeCell('firstStart') },
  { id: 'lastStop', header: 'Last stop', zoned: true, value: time('lastStop'), render: timeCell('lastStop') },
];

const DISTANCE: ReportColumn[] = [vehicle, plate, branch, periodCol, kmCol(), count('tripCount', 'Trips'), duration('runningSec', 'Running'), duration('offlineSec', 'Offline')];

const ENGINE_HOURS: ReportColumn[] = [
  vehicle,
  plate,
  periodCol,
  duration('engineSec', 'Engine on'),
  duration('runningSec', 'Running'),
  duration('idleSec', 'Idle'),
  { id: 'idlePct', header: 'Idle %', value: num('idlePct'), numeric: true, format: (v) => `${v.toFixed(1)}%` },
  kmCol(),
];

const wholeRupees = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;
const IDLE_COST: ReportColumn[] = [
  vehicle,
  plate,
  periodCol,
  duration('idleSec', 'Idle'),
  { id: 'idlePct', header: 'Idle %', value: num('idlePct'), numeric: true, format: (v) => `${v.toFixed(1)}%` },
  { id: 'litresPerHour', header: 'L / hour', value: num('litresPerHour'), numeric: true, format: (v) => v.toFixed(2) },
  { id: 'litres', header: 'Fuel wasted (L)', value: num('litres'), numeric: true, total: 'sum', format: (v) => v.toFixed(2) },
  {
    id: 'pricePerL',
    header: 'Price / L',
    value: num('pricePerL'),
    numeric: true,
    render: (r) => (
      <span className="tabular-nums" title={r.priceSource === 'FUEL_LOG' ? i18n.t('From the latest fuel bill') : i18n.t('Default price (no recent fuel bill)')}>
        ₹{(r.pricePerL as number).toFixed(2)}
        {r.priceSource !== 'FUEL_LOG' && <span className="text-muted-foreground"> *</span>}
      </span>
    ),
  },
  { id: 'rupees', header: 'Cost', value: num('rupees'), numeric: true, total: 'sum', format: wholeRupees, className: 'font-semibold' },
];

const BATTERY_VARIANT = { ok: 'success', warn: 'warning', bad: 'destructive', muted: 'muted' } as const;
const BATTERY_HEALTH: ReportColumn[] = [
  vehicle,
  plate,
  branch,
  {
    id: 'status',
    header: 'Battery',
    value: str('status'),
    render: (r) => {
      const m = BATTERY_STATUS_META[r.status as BatteryStatus];
      return <Badge variant={m ? BATTERY_VARIANT[m.tone] : 'secondary'}>{m ? i18n.t(m.label) : (r.status as string)}</Badge>;
    },
  },
  { id: 'systemV', header: 'System', value: num('systemV'), render: (r) => (r.systemV ? `${r.systemV as number} V` : '—') },
  optNum('restV', 'Resting (V)', 2),
  optNum('lowestRestV', 'Lowest resting (V)', 2),
  optNum('chargeV', 'Charging (V)', 2),
  optNum('trendV', 'Change (V)', 2),
  {
    id: 'advice',
    header: 'What to do',
    value: str('advice'),
    render: (r) => (
      <ul className="block max-w-[32rem] list-disc space-y-0.5 ps-4 text-sm whitespace-normal">
        {batteryReasons(r as unknown as BatteryHealthReportRow, (k: string, v?: Record<string, string | number>) => i18n.t(k, v)).map((line, i, all) => (
          <li key={i} className={i === all.length - 1 ? 'font-medium' : undefined}>
            {line}
          </li>
        ))}
      </ul>
    ),
  },
];

const STATE_BADGE = (on: boolean | null) =>
  on === null ? <span className="text-muted-foreground">—</span> : <Badge variant={on ? 'success' : 'muted'}>{on ? i18n.t('On') : i18n.t('Off')}</Badge>;

const POSITIONS: ReportColumn[] = [
  { id: 'fixTime', header: 'GPS time', zoned: true, value: time('fixTime'), render: timeCell('fixTime') },
  { id: 'serverTime', header: 'Received', zoned: true, value: time('serverTime'), render: timeCell('serverTime') },
  { id: 'lat', header: 'Location', value: coordValue('lat', 'lng'), render: coords('lat', 'lng') },
  { id: 'address', header: 'Address', value: str('address'), render: text('address') },
  { id: 'speedKph', header: 'km/h', value: num('speedKph'), numeric: true, total: 'max', format: int },
  count('course', 'Course', undefined),
  count('satellites', 'Sats', undefined),
  { id: 'valid', header: 'Fix', value: (r) => (r.valid ? 1 : 0), render: (r) => <Badge variant={r.valid ? 'success' : 'warning'}>{r.valid ? i18n.t('Valid') : i18n.t('No fix')}</Badge> },
  { id: 'ignition', header: 'Ignition', value: (r) => (r.ignition === null ? null : r.ignition ? 1 : 0), render: (r) => STATE_BADGE(r.ignition as boolean | null) },
  optNum('extVoltage', 'Ext. V', 2),
  optNum('batteryLevel', 'Battery %', 0),
  optNum('gsmSignal', 'GSM', 0),
  optNum('odometerKm', 'Odometer (km)', 1),
  { id: 'alarm', header: 'Alarm', value: str('alarm'), render: (r) => (r.alarm ? <Badge variant="destructive">{i18n.t(humanize(r.alarm as string))}</Badge> : <span className="text-muted-foreground">—</span>) },
  { id: 'flags', header: 'Flags', value: str('flags'), render: text('flags') },
];

const OVERSPEED: ReportColumn[] = [
  vehicle,
  plate,
  { id: 'startTime', header: 'Start', zoned: true, value: time('startTime'), render: timeCell('startTime') },
  { id: 'endTime', header: 'End', zoned: true, value: time('endTime'), render: timeCell('endTime') },
  duration('durationSec', 'Duration'),
  count('limitKph', 'Limit (km/h)', undefined),
  {
    id: 'maxSpeedKph',
    header: 'Max (km/h)',
    value: num('maxSpeedKph'),
    numeric: true,
    total: 'max',
    format: int,
    render: (r) => <span className="font-semibold text-destructive tabular-nums">{int(r.maxSpeedKph as number)}</span>,
  },
  count('avgSpeedKph', 'Avg (km/h)', undefined),
  { id: 'address', header: 'Peak at', value: place('address', 'lat', 'lng'), render: placeCell('address', 'lat', 'lng') },
];

const IGNITION: ReportColumn[] = [
  vehicle,
  plate,
  { id: 'time', header: 'Time', zoned: true, value: time('time'), render: timeCell('time') },
  { id: 'state', header: 'Ignition', value: str('state'), render: (r) => STATE_BADGE(r.state === 'ON') },
  duration('previousStateSec', 'Previous state for', undefined),
  { id: 'address', header: 'Location', value: place('address', 'lat', 'lng'), render: placeCell('address', 'lat', 'lng') },
];

const CONTINUOUS_DRIVING: ReportColumn[] = [
  vehicle,
  plate,
  { id: 'startTime', header: 'Start', zoned: true, value: time('startTime'), render: timeCell('startTime') },
  { id: 'endTime', header: 'End', zoned: true, value: time('endTime'), render: timeCell('endTime') },
  duration('drivingSec', 'Driving'),
  duration('spanSec', 'Span', undefined),
  duration('longestBreakSec', 'Longest break', undefined),
  count('trips', 'Trips', undefined),
  kmCol(),
  { id: 'startAddress', header: 'From', value: place('startAddress', 'startLat', 'startLng'), render: placeCell('startAddress', 'startLat', 'startLng') },
  { id: 'endAddress', header: 'To', value: place('endAddress', 'endLat', 'endLng'), render: placeCell('endAddress', 'endLat', 'endLng') },
];

const EVENT_SUMMARY: ReportColumn[] = [
  vehicle,
  plate,
  { id: 'type', header: 'Event', value: (r) => ALERT_TYPE_MAP[r.type as AlertDto['type']]?.label ?? (r.type as string), render: (r) => alertTypeLabel(r) },
  count('count', 'Count'),
  count('criticalCount', 'Critical'),
  { id: 'firstAt', header: 'First', zoned: true, value: time('firstAt'), render: timeCell('firstAt') },
  { id: 'lastAt', header: 'Last', zoned: true, value: time('lastAt'), render: timeCell('lastAt') },
];

const km2 = (v: number) => v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const GEOFENCE_DISTANCE: ReportColumn[] = [
  vehicle,
  plate,
  { id: 'fromGeofenceName', header: 'From geofence', value: str('fromGeofenceName') },
  { id: 'outTime', header: 'Out time', zoned: true, value: time('outTime'), render: timeCell('outTime') },
  { id: 'toGeofenceName', header: 'To geofence', value: str('toGeofenceName') },
  { id: 'inTime', header: 'In time', zoned: true, value: time('inTime'), render: (r) => (r.inTime ? timeCell('inTime')(r) : <Badge variant="secondary">{i18n.t('Not yet')}</Badge>) },
  duration('travelSec', 'Travel time'),
  { id: 'distanceKm', header: 'Distance (km)', value: num('distanceKm'), numeric: true, total: 'sum', format: km2 },
  { id: 'historyLink', header: 'History on map', value: () => null, render: (r) => <GeofenceHistoryLink row={r} /> },
];

const GEOFENCE_SUMMARY: ReportColumn[] = [
  vehicle,
  { id: 'geofenceName', header: 'Geofence', value: str('geofenceName') },
  count('visits', 'Visits'),
  duration('insideSec', 'Time inside'),
  duration('avgVisitSec', 'Avg visit', undefined),
  { id: 'firstEnter', header: 'First entry', zoned: true, value: time('firstEnter'), render: timeCell('firstEnter') },
  { id: 'lastExit', header: 'Last exit', zoned: true, value: time('lastExit'), render: (r) => (r.lastExit ? timeCell('lastExit')(r) : <Badge variant="default">{i18n.t('Inside')}</Badge>) },
];

export const DEVICE_STATUS_META: Record<string, { label: string; variant: 'success' | 'warning' | 'destructive' | 'muted' | 'secondary' }> = {
  ACTIVE: { label: 'Active', variant: 'success' },
  NO_GPS: { label: 'No GPS fix', variant: 'warning' },
  INACTIVE: { label: 'Inactive', variant: 'destructive' },
  NEVER_CONNECTED: { label: 'Never connected', variant: 'muted' },
  NO_DEVICE: { label: 'No device', variant: 'secondary' },
};

const DEVICE_STATUS: ReportColumn[] = [
  vehicle,
  plate,
  branch,
  {
    id: 'status',
    header: 'Status',
    value: str('status'),
    render: (r) => {
      const m = DEVICE_STATUS_META[r.status as string];
      return <Badge variant={m?.variant ?? 'secondary'}>{m ? i18n.t(m.label) : (r.status as string)}</Badge>;
    },
  },
  { id: 'uniqueId', header: 'IMEI', value: str('uniqueId'), render: (r) => <span className="font-mono text-xs">{(r.uniqueId as string) ?? '—'}</span> },
  { id: 'model', header: 'Model', value: str('model'), render: text('model') },
  { id: 'lastSeenAt', header: 'Last data', zoned: true, value: time('lastSeenAt'), render: timeCell('lastSeenAt') },
  { id: 'lastFixTime', header: 'Last GPS fix', zoned: true, value: time('lastFixTime'), render: timeCell('lastFixTime') },
  duration('inactiveSec', 'No data for', undefined),
  optNum('batteryLevel', 'Battery %', 0),
  optNum('extVoltage', 'Ext. V', 2),
  { id: 'address', header: 'Last location', value: place('address', 'lat', 'lng'), render: placeCell('address', 'lat', 'lng') },
];

const DRIVERS: ReportColumn[] = [
  { id: 'driverName', header: 'Driver', value: str('driverName'), render: (r) => <span className="font-medium">{r.driverName as string}</span> },
  { id: 'employeeId', header: 'Employee ID', value: str('employeeId'), render: text('employeeId') },
  { id: 'vehicles', header: 'Vehicles', value: str('vehicles'), render: text('vehicles') },
  count('sessions', 'Sessions'),
  count('tripCount', 'Trips'),
  kmCol(),
  duration('drivingSec', 'Driving'),
  count('maxSpeedKph', 'Max (km/h)', 'max'),
  count('overspeedCount', 'Overspeed'),
  { id: 'firstStart', header: 'First start', zoned: true, value: time('firstStart'), render: timeCell('firstStart') },
  { id: 'lastEnd', header: 'Last end', zoned: true, value: time('lastEnd'), render: (r) => (r.lastEnd ? timeCell('lastEnd')(r) : <Badge variant="success">{i18n.t('Driving now')}</Badge>) },
];

export const DOCUMENT_REPORT_STATUS: Record<string, { label: string; variant: 'success' | 'warning' | 'destructive' | 'muted' }> = {
  VALID: { label: 'Valid', variant: 'success' },
  EXPIRING: { label: 'Expiring soon', variant: 'warning' },
  EXPIRED: { label: 'Expired', variant: 'destructive' },
  NO_EXPIRY: { label: 'No expiry date', variant: 'muted' },
  OK: { label: 'OK', variant: 'success' },
  DUE_SOON: { label: 'Due soon', variant: 'warning' },
  OVERDUE: { label: 'Overdue', variant: 'destructive' },
};

const DOCUMENTS: ReportColumn[] = [
  { id: 'vehicle', header: 'Vehicle', value: str('vehicle'), render: (r) => (r.vehicle ? <span className="font-medium">{r.vehicle as string}</span> : <span className="text-muted-foreground">—</span>) },
  { id: 'driver', header: 'Driver', value: str('driver'), render: text('driver') },
  { id: 'kind', header: 'Type', value: str('kind'), render: (r) => (r.kind === 'SERVICE' ? i18n.t('Service') : i18n.t('Document')) },
  { id: 'item', header: 'Item', value: (r) => (r.kind === 'SERVICE' ? (r.item as string) : i18n.t(r.item as string)), render: (r) => (r.kind === 'SERVICE' ? (r.item as string) : i18n.t(r.item as string)) },
  { id: 'number', header: 'Number', value: str('number'), render: text('number', 'font-mono text-xs') },
  { id: 'dueOn', header: 'Expires / due on', value: str('dueOn'), render: (r) => <span className="tabular-nums">{(r.dueOn as string) ?? '—'}</span> },
  { id: 'dueOdometerKm', header: 'Due at (km)', value: num('dueOdometerKm'), numeric: true, format: int },
  { id: 'daysLeft', header: 'Days left', value: num('daysLeft'), numeric: true, format: int },
  { id: 'kmLeft', header: 'Km left', value: num('kmLeft'), numeric: true, format: int },
  {
    id: 'status',
    header: 'Status',
    value: str('status'),
    render: (r) => {
      const m = DOCUMENT_REPORT_STATUS[r.status as string];
      return <Badge variant={m?.variant ?? 'secondary'}>{m ? i18n.t(m.label) : (r.status as string)}</Badge>;
    },
  },
];

const litres = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 1 });

const FUEL: ReportColumn[] = [
  vehicle,
  plate,
  { id: 'day', header: 'Day', value: str('day'), render: (r) => <span className="tabular-nums">{r.day as string}</span> },
  { id: 'startL', header: 'Start (L)', value: num('startL'), numeric: true, format: litres },
  { id: 'endL', header: 'End (L)', value: num('endL'), numeric: true, format: litres },
  count('refills', 'Refills'),
  { id: 'refillL', header: 'Refilled (L)', value: num('refillL'), numeric: true, total: 'sum', format: litres },
  count('drains', 'Drains'),
  {
    id: 'drainL',
    header: 'Drained (L)',
    value: num('drainL'),
    numeric: true,
    total: 'sum',
    format: litres,
    render: (r) => ((r.drainL as number) > 0 ? <span className="font-medium text-destructive tabular-nums">{litres(r.drainL as number)}</span> : <span className="tabular-nums">0</span>),
  },
  { id: 'consumptionL', header: 'Consumed (L)', value: num('consumptionL'), numeric: true, total: 'sum', format: litres },
  kmCol(),
  { id: 'kmPerL', header: 'km/L', value: num('kmPerL'), numeric: true, format: (v) => v.toFixed(2) },
  { id: 'lPer100Km', header: 'L/100 km', value: num('lPer100Km'), numeric: true, format: (v) => v.toFixed(1) },
];

const VISIT_LOG: ReportColumn[] = [
  vehicle,
  { id: 'startTime', header: 'Arrived', zoned: true, value: time('startTime'), render: timeCell('startTime') },
  { id: 'endTime', header: 'Left', zoned: true, value: time('endTime'), render: timeCell('endTime') },
  duration('durationSec', 'Time spent'),
  { id: 'address', header: 'Place', value: place('address', 'lat', 'lng'), render: placeCell('address', 'lat', 'lng') },
  {
    id: 'outcome',
    header: 'Outcome',
    value: str('outcome'),
    render: (r) =>
      r.outcome ? <Badge variant={r.outcome === 'ORDER' || r.outcome === 'MET' ? 'success' : 'secondary'}>{i18n.t(VISIT_OUTCOME_LABELS[r.outcome as VisitOutcome])}</Badge> : <span className="text-muted-foreground">{i18n.t('Not marked')}</span>,
  },
  { id: 'note', header: 'Note', value: str('note'), render: text('note') },
];

const TRAVEL_CLAIM: ReportColumn[] = [
  vehicle,
  { id: 'day', header: 'Day', value: str('day'), render: (r) => <span className="tabular-nums">{periodLabel(r.day as string)}</span> },
  count('trips', 'Trips'),
  { id: 'distanceKm', header: 'Travelled (km)', value: num('distanceKm'), numeric: true, total: 'sum', format: km },
  { id: 'personalKm', header: 'Personal (km)', value: num('personalKm'), numeric: true, total: 'sum', format: km },
  { id: 'claimKm', header: 'Claim (km)', value: num('claimKm'), numeric: true, total: 'sum', format: km, className: 'font-semibold' },
  { id: 'ratePerKm', header: 'Rate / km', value: num('ratePerKm'), numeric: true, format: (v) => `₹${v.toFixed(2)}` },
  { id: 'amount', header: 'Amount', value: num('amount'), numeric: true, total: 'sum', format: (v) => `₹${Math.round(v).toLocaleString('en-IN')}`, className: 'font-semibold' },
];

const rupees = (v: number) => `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const rupeeCol = (id: string, header: string, total?: Total): ReportColumn => ({ id, header, value: num(id), numeric: true, total, format: rupees });

/** Manual calculation from fuel fill-ups entered in Fuel & expenses; separate from the fuel-sensor FUEL report. */
const MILEAGE: ReportColumn[] = [
  vehicle,
  plate,
  { id: 'fromAt', header: 'From (full tank)', zoned: true, value: time('fromAt'), render: timeCell('fromAt') },
  { id: 'toAt', header: 'To (full tank)', zoned: true, value: time('toAt'), render: timeCell('toAt') },
  count('fillUps', 'Fill-ups'),
  { id: 'litres', header: 'Litres', value: num('litres'), numeric: true, total: 'sum', format: litres },
  rupeeCol('fuelCost', 'Fuel cost', 'sum'),
  kmCol(),
  { id: 'kmPerL', header: 'Mileage (km/L)', value: num('kmPerL'), numeric: true, format: (v) => v.toFixed(1), render: (r) => <span className="font-semibold tabular-nums">{typeof r.kmPerL === 'number' ? r.kmPerL.toFixed(1) : '—'}</span> },
  rupeeCol('costPerKm', 'Fuel cost / km'),
];

const FUEL_EVENTS: ReportColumn[] = [
  vehicle,
  plate,
  {
    id: 'type',
    header: 'Event',
    value: (r) => (r.type === 'REFILL' ? 'Refill' : 'Drain'),
    render: (r) => <Badge variant={r.type === 'REFILL' ? 'success' : 'destructive'}>{r.type === 'REFILL' ? i18n.t('Refill') : i18n.t('Drain')}</Badge>,
  },
  { id: 'startTime', header: 'Start', zoned: true, value: time('startTime'), render: timeCell('startTime') },
  { id: 'endTime', header: 'End', zoned: true, value: time('endTime'), render: timeCell('endTime') },
  { id: 'litresBefore', header: 'Before (L)', value: num('litresBefore'), numeric: true, format: litres },
  { id: 'litresAfter', header: 'After (L)', value: num('litresAfter'), numeric: true, format: litres },
  { id: 'deltaL', header: 'Change (L)', value: (r) => (r.type === 'REFILL' ? (r.deltaL as number) : -(r.deltaL as number)), numeric: true, format: (v) => (v > 0 ? `+${litres(v)}` : litres(v)) },
  { id: 'address', header: 'Location', value: place('address', 'lat', 'lng'), render: placeCell('address', 'lat', 'lng') },
];

const ioStatus = (r: Row) => (r.kind === 'AC' ? (r.on ? 'On' : 'Off') : r.on ? 'Open' : 'Closed');

const AC_DOOR: ReportColumn[] = [
  vehicle,
  plate,
  { id: 'kind', header: 'Sensor', value: (r) => (r.kind === 'AC' ? 'AC' : 'Door'), render: (r) => (r.kind === 'AC' ? i18n.t('AC') : i18n.t('Door')) },
  {
    id: 'on',
    header: 'Status',
    value: ioStatus,
    render: (r) => <Badge variant={r.on ? 'success' : 'secondary'}>{i18n.t(ioStatus(r))}</Badge>,
  },
  { id: 'startTime', header: 'Start', zoned: true, value: time('startTime'), render: timeCell('startTime') },
  { id: 'endTime', header: 'End', zoned: true, value: time('endTime'), render: (r) => (r.endTime ? timeCell('endTime')(r) : <span className="text-muted-foreground">{i18n.t('Ongoing')}</span>) },
  duration('durationSec', 'Duration', undefined),
  duration('engineOffSec', 'Engine off', undefined),
  kmCol('distanceKm', undefined),
  { id: 'startAddress', header: 'Start address', value: place('startAddress', 'startLat', 'startLng'), render: placeCell('startAddress', 'startLat', 'startLng') },
  { id: 'endAddress', header: 'End address', value: place('endAddress', 'endLat', 'endLng'), render: placeCell('endAddress', 'endLat', 'endLng') },
];

const AC_DOOR_DAILY: ReportColumn[] = [
  vehicle,
  plate,
  { id: 'day', header: 'Day', value: str('day'), render: text('day') },
  duration('acOnSec', 'AC on'),
  duration('acOnEngineOffSec', 'AC on, engine off'),
  count('acOnCount', 'AC switch-ons'),
  kmCol('acDistanceKm'),
  count('doorOpenCount', 'Door opened'),
  duration('doorOpenSec', 'Door open time'),
];

const hm = (min: number) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, '0')}m`;
const minutes = (id: string, header: string, total: Total | undefined = 'sum'): ReportColumn => ({ id, header, value: num(id), numeric: true, total, format: hm });
const countCol = (id: string, header: string): ReportColumn => ({ id, header, value: num(id), numeric: true, total: 'sum', format: int });
const words = (k: string) => (r: Row) => {
  const v = r[k] as string | null | undefined;
  return v ? i18n.t(humanize(v)) : null;
};
const staffName: ReportColumn = { id: 'name', header: 'Staff', value: str('name'), render: (r) => <span className="font-medium">{r.name as string}</span> };
const staffId: ReportColumn = { id: 'employeeId', header: 'Staff ID', value: str('employeeId') };
const staffBranch: ReportColumn = { id: 'branch', header: 'Branch', value: str('branch') };

const ATTENDANCE_DAILY: ReportColumn[] = [
  { id: 'day', header: 'Date', value: str('day') },
  staffName,
  staffId,
  staffBranch,
  { id: 'shift', header: 'Shift', value: str('shift') },
  { id: 'status', header: 'Status', value: words('status') },
  { id: 'firstIn', header: 'First in', zoned: true, value: time('firstIn'), render: timeCell('firstIn') },
  { id: 'lastOut', header: 'Last out', zoned: true, value: time('lastOut'), render: timeCell('lastOut') },
  minutes('workedMin', 'Hours worked'),
  minutes('onSiteMin', 'Hours on site'),
  minutes('officialMin', 'Official duty'),
  minutes('personalMin', 'Personal'),
  minutes('unexplainedMin', 'Unexplained'),
  minutes('noSignalMin', 'No signal'),
  countCol('lateMin', 'Late (min)'),
  countCol('earlyMin', 'Early exit (min)'),
  countCol('overtimeMin', 'Overtime (min)'),
  { id: 'site', header: 'Site', value: str('site') },
  { id: 'inLocation', header: 'First in location', value: str('inLocation') },
  { id: 'outLocation', header: 'Last out location', value: str('outLocation') },
  { id: 'selfie', header: 'Selfie', value: str('selfie') },
  { id: 'selfieLocation', header: 'Selfie location', value: str('selfieLocation') },
  { id: 'video', header: 'Video', value: str('video') },
  { id: 'corrected', header: 'Corrected', value: str('corrected') },
];

const ATTENDANCE_PAYROLL: ReportColumn[] = [
  staffId,
  staffName,
  staffBranch,
  countCol('workingDays', 'Working days'),
  countCol('presentDays', 'Present days'),
  countCol('halfDays', 'Half days'),
  countCol('absentDays', 'Absent days'),
  countCol('weeklyOffs', 'Weekly offs'),
  { id: 'payableDays', header: 'Payable days', value: num('payableDays'), numeric: true, total: 'sum', format: (v) => String(v) },
  { id: 'lopDays', header: 'LOP days', value: num('lopDays'), numeric: true, total: 'sum', format: (v) => String(v) },
  countCol('lateDays', 'Late days'),
  countCol('lateMinutes', 'Late (min)'),
  countCol('earlyLeaveDays', 'Early leave days'),
  countCol('earlyLeaveMinutes', 'Early leave (min)'),
  { id: 'workedHours', header: 'Worked (h)', value: num('workedHours'), numeric: true, total: 'sum', format: (v) => v.toFixed(2) },
  { id: 'overtimeHours', header: 'Overtime (h)', value: num('overtimeHours'), numeric: true, total: 'sum', format: (v) => v.toFixed(2) },
  { id: 'officialDutyHours', header: 'Official duty (h)', value: num('officialDutyHours'), numeric: true, total: 'sum', format: (v) => v.toFixed(2) },
  { id: 'unexplainedHours', header: 'Unexplained (h)', value: num('unexplainedHours'), numeric: true, total: 'sum', format: (v) => v.toFixed(2) },
  countCol('correctedDays', 'Corrected days'),
  countCol('holidays', 'Holidays'),
  { id: 'paidLeaveDays', header: 'Paid leave', value: num('paidLeaveDays'), numeric: true, total: 'sum', format: (v) => String(v) },
  { id: 'unpaidLeaveDays', header: 'Unpaid leave', value: num('unpaidLeaveDays'), numeric: true, total: 'sum', format: (v) => String(v) },
  countCol('workFromHomeDays', 'Work from home days'),
  { id: 'overtimeWaitingHours', header: 'Overtime waiting (h)', value: num('overtimeWaitingHours'), numeric: true, total: 'sum', format: (v) => v.toFixed(2) },
  { id: 'earlyWorkWaitingHours', header: 'Early work waiting (h)', value: num('earlyWorkWaitingHours'), numeric: true, total: 'sum', format: (v) => v.toFixed(2) },
  countCol('noCheckOutDays', 'No check-out days'),
  countCol('fakeGpsDays', 'Fake GPS days'),
  countCol('faceMismatchDays', 'Face mismatch days'),
  { id: 'expenses', header: 'Expenses approved (₹)', value: num('expenses'), numeric: true, total: 'sum', format: (v) => v.toLocaleString('en-IN') },
];

const ATTENDANCE_SUMMARY: ReportColumn[] = [
  staffName,
  staffId,
  staffBranch,
  countCol('workingDays', 'Working days'),
  countCol('presentDays', 'Present'),
  countCol('lateDays', 'Late'),
  countCol('halfDays', 'Half days'),
  countCol('absentDays', 'Absent'),
  countCol('daysOff', 'Days off'),
  { id: 'attendancePct', header: 'Attendance %', value: num('attendancePct'), numeric: true, format: (v) => `${v}%` },
  minutes('workedMin', 'Hours worked'),
  minutes('avgWorkedMin', 'Avg hours / day', undefined),
  minutes('officialMin', 'Official duty'),
  minutes('personalMin', 'Personal'),
  minutes('unexplainedMin', 'Unexplained'),
  minutes('noSignalMin', 'No signal'),
  countCol('lateMin', 'Late (min)'),
  countCol('earlyMin', 'Early exit (min)'),
  countCol('overtimeMin', 'Overtime (min)'),
  countCol('selfiesTaken', 'Selfies taken'),
  countCol('selfiesMissing', 'Selfies missing'),
  countCol('correctedDays', 'Corrected days'),
];

const ATTENDANCE_OUTINGS: ReportColumn[] = [
  { id: 'day', header: 'Date', value: str('day') },
  staffName,
  staffId,
  staffBranch,
  { id: 'site', header: 'Site', value: str('site') },
  { id: 'leftAt', header: 'Left', zoned: true, value: time('leftAt'), render: timeCell('leftAt') },
  { id: 'returnedAt', header: 'Returned', zoned: true, value: time('returnedAt'), render: timeCell('returnedAt') },
  countCol('minutes', 'Minutes'),
  { id: 'kind', header: 'Counts as', value: words('kind') },
  { id: 'employeeSaid', header: 'Employee said', value: words('employeeSaid') },
  { id: 'employeeNote', header: 'Employee note', value: str('employeeNote') },
  { id: 'decidedBy', header: 'Decided by', value: str('decidedBy') },
  { id: 'note', header: 'Note', value: str('note') },
  { id: 'location', header: 'Location', value: str('location') },
];

const ATTENDANCE_CORRECTIONS: ReportColumn[] = [
  { id: 'day', header: 'Date', value: str('day') },
  staffName,
  staffId,
  staffBranch,
  { id: 'calculated', header: 'Calculated', value: words('calculated') },
  { id: 'correctedTo', header: 'Corrected to', value: words('correctedTo') },
  { id: 'note', header: 'Reason', value: str('note') },
  { id: 'correctedBy', header: 'Corrected by', value: str('correctedBy') },
  { id: 'correctedAt', header: 'Corrected at', zoned: true, value: time('correctedAt'), render: timeCell('correctedAt') },
];

const pct1 = (v: number) => `${Number.isInteger(v) ? v : v.toFixed(1)}%`;
const min1 = (v: number) => v.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** "done / total" cell; sorts and totals by the first number. */
const ofCol = (id: string, totalId: string, header: string): ReportColumn => ({
  id,
  header,
  value: num(id),
  numeric: true,
  total: 'sum',
  format: int,
  render: (r) => (
    <span className="tabular-nums">
      {int(Number(r[id] ?? 0))} / {int(Number(r[totalId] ?? 0))}
    </span>
  ),
});
const TRIP_STATUS_VARIANT: Record<string, 'success' | 'warning' | 'secondary' | 'outline'> = { COMPLETED: 'success', INCOMPLETE: 'warning', CANCELLED: 'secondary' };

/** First column header per grouping of the trip performance report. */
export const TRIP_PERFORMANCE_GROUP_HEADER: Record<TripPerformanceGroupBy, string> = { ROUTE: 'Route', DRIVER: 'Driver', VEHICLE: 'Vehicle' };

const TRIP_PERFORMANCE: ReportColumn[] = [
  { id: 'groupName', header: 'Route', value: str('groupName'), render: (r) => <span className="font-medium">{r.groupName as string}</span> },
  countCol('trips', 'Trips'),
  countCol('completed', 'Completed'),
  countCol('incomplete', 'Incomplete'),
  countCol('cancelled', 'Cancelled'),
  { id: 'onTimePct', header: 'On time %', value: num('onTimePct'), numeric: true, format: pct1 },
  ofCol('onTimeStops', 'ratedStops', 'Stops on time'),
  { id: 'avgStartDelayMin', header: 'Avg start delay (min)', value: num('avgStartDelayMin'), numeric: true, format: min1 },
  { id: 'avgStopDelayMin', header: 'Avg stop delay (min)', value: num('avgStopDelayMin'), numeric: true, format: min1 },
  countCol('skippedStops', 'Skipped stops'),
  { id: 'plannedKm', header: 'Planned km', value: num('plannedKm'), numeric: true, total: 'sum', format: km },
  { id: 'actualKm', header: 'Actual km', value: num('actualKm'), numeric: true, total: 'sum', format: km },
  countCol('deviations', 'Deviations'),
];

const PLANNED_TRIPS: ReportColumn[] = [
  { id: 'routeName', header: 'Route', value: str('routeName'), render: (r) => <span className="font-medium">{r.routeName as string}</span> },
  vehicle,
  plate,
  { id: 'driverName', header: 'Driver', value: str('driverName'), render: text('driverName') },
  {
    id: 'status',
    header: 'Status',
    value: words('status'),
    render: (r) => <Badge variant={TRIP_STATUS_VARIANT[r.status as string] ?? 'outline'}>{words('status')(r)}</Badge>,
  },
  { id: 'plannedStart', header: 'Planned start', zoned: true, value: time('plannedStart'), render: timeCell('plannedStart') },
  { id: 'actualStart', header: 'Actual start', zoned: true, value: time('actualStart'), render: timeCell('actualStart') },
  { id: 'plannedEnd', header: 'Planned end', zoned: true, value: time('plannedEnd'), render: timeCell('plannedEnd') },
  { id: 'actualEnd', header: 'Actual end', zoned: true, value: time('actualEnd'), render: timeCell('actualEnd') },
  { id: 'startDelayMin', header: 'Start delay (min)', value: num('startDelayMin'), numeric: true, format: min1 },
  { id: 'delayMin', header: 'Delay (min)', value: num('delayMin'), numeric: true, format: min1 },
  ofCol('stopsDone', 'stopCount', 'Stops done'),
  countCol('skippedStops', 'Skipped'),
  countCol('deviationCount', 'Deviations'),
  { id: 'plannedKm', header: 'Planned km', value: num('plannedKm'), numeric: true, total: 'sum', format: km },
  kmCol('distanceKm'),
];

const groupedColumns = new WeakMap<ReportTypeDef, Map<TripPerformanceGroupBy, ReportColumn[]>>();

/**
 * Columns for a report result: the trip performance report names its first column after the grouping. The array is
 * cached per definition and grouping so it keeps its identity across renders (ReportTable memoises on `columns` and
 * reports its view to the page; a fresh array each render looped "Maximum update depth exceeded").
 */
export function columnsForResult(def: ReportTypeDef, groupBy?: TripPerformanceGroupBy): ReportColumn[] {
  if (def.type !== 'TRIP_PERFORMANCE' || !groupBy) return def.columns;
  let byGroup = groupedColumns.get(def);
  if (!byGroup) groupedColumns.set(def, (byGroup = new Map()));
  let cols = byGroup.get(groupBy);
  if (!cols) byGroup.set(groupBy, (cols = def.columns.map((c, i) => (i === 0 ? { ...c, header: TRIP_PERFORMANCE_GROUP_HEADER[groupBy] } : c))));
  return cols;
}

export type ReportCategory = 'Staff attendance' | 'Routes & trips' | 'Activity' | 'Driving' | 'Events' | 'Geofences' | 'Fuel' | 'Fuel log (manual)' | 'Sensors' | 'Devices' | 'Compliance';
export const REPORT_CATEGORIES: ReportCategory[] = ['Activity', 'Driving', 'Routes & trips', 'Events', 'Geofences', 'Fuel', 'Fuel log (manual)', 'Sensors', 'Devices', 'Compliance', 'Staff attendance'];

/** Categories shown only with a module permission (the API refuses those reports without it too). */
export const CATEGORY_PERMISSION: Partial<Record<ReportCategory, 'attendance' | 'plannedTrips'>> = { 'Staff attendance': 'attendance', 'Routes & trips': 'plannedTrips' };

export const REPORT_DEFS: ReportTypeDef[] = [
  { type: 'SUMMARY', category: 'Activity', label: 'Summary', description: 'Distance, running/idle/stop time and trips per vehicle by day, week or month.', icon: SigmaIcon, columns: SUMMARY },
  { type: 'CONSOLIDATED', category: 'Activity', label: 'Consolidated', description: 'One line per vehicle for the whole period, with alerts and geofence visits.', icon: LayersIcon, columns: CONSOLIDATED },
  { type: 'DISTANCE', category: 'Activity', label: 'Distance', description: 'Kilometres per vehicle by day, week or month, with offline time.', icon: RulerIcon, columns: DISTANCE },
  { type: 'ENGINE_HOURS', category: 'Activity', label: 'Engine hours', description: 'Engine-on, running and idle hours with idle percentage.', icon: TimerIcon, columns: ENGINE_HOURS },
  { type: 'VISIT_LOG', category: 'Activity', label: 'Visit log', description: 'Staff phone stops of 10 minutes or more with where, how long, and what the employee marked (met, not available, order taken).', icon: BriefcaseIcon, columns: VISIT_LOG },
  { type: 'TRAVEL_CLAIM', category: 'Activity', label: 'Travel claim', description: 'Travel allowance per person per day: km travelled, personal trips left out, × rate per km.', icon: CarFrontIcon, columns: TRAVEL_CLAIM },
  { type: 'IDLE_COST', category: 'Fuel', label: 'Idle cost (₹)', description: 'Idle time (engine on, standing) turned into litres and rupees per vehicle: price from the latest fuel bill, else the default.', icon: IndianRupeeIcon, columns: IDLE_COST },
  { type: 'BATTERY_HEALTH', category: 'Devices', label: 'Battery health', description: 'Vehicle battery and charging check from the tracker voltage: weak, replace soon, not charging or overcharging (up to 31 days).', icon: BatteryMediumIcon, columns: BATTERY_HEALTH },
  { type: 'TRIPS', category: 'Activity', label: 'Trips', description: 'Every trip with start/end, duration, distance and speeds.', icon: RouteIcon, columns: TRIPS, drill: windowOf('startTime', 'endTime') },
  { type: 'STOPS', category: 'Activity', label: 'Stops', description: 'Parked and idle stops with location and duration.', icon: ParkingSquareIcon, columns: STOPS, drill: windowOf('startTime', 'endTime', 5) },
  { type: 'HALT', category: 'Activity', label: 'Halts', description: 'Long stoppages with the engine off (default 30 min or more).', icon: CirclePauseIcon, columns: STOPS, drill: windowOf('startTime', 'endTime', 5) },
  { type: 'POSITIONS', category: 'Activity', label: 'Positions', description: 'Raw GPS points of one vehicle (up to 7 days): speed, ignition, power.', icon: MapPinnedIcon, columns: POSITIONS },
  { type: 'IDLE', category: 'Driving', label: 'Idling', description: 'Stops with the engine running — fuel wasted while stationary.', icon: ClockIcon, columns: STOPS, drill: windowOf('startTime', 'endTime', 5) },
  { type: 'OVERSPEED', category: 'Driving', label: 'Over-speed', description: "Speeding episodes above each vehicle's limit with peak speed and duration.", icon: GaugeIcon, columns: OVERSPEED, drill: windowOf('startTime', 'endTime', 2) },
  { type: 'TRIP_SAFETY', category: 'Driving', label: 'Trip safety & violations', description: 'Every trip with how many seat belt, phone, fatigue, distraction, collision, lane, too-close, blind spot, overspeed, harsh driving and SOS violations happened, a safety score, and where and when each one occurred (with clips).', icon: ShieldAlertIcon, columns: TRIP_SAFETY, drill: windowOf('startTime', 'endTime') },
  { type: 'CONTINUOUS_DRIVING', category: 'Driving', label: 'Continuous driving', description: 'Driving stretches without a proper break (default 4 h / 15 min rule).', icon: CoffeeIcon, columns: CONTINUOUS_DRIVING, drill: windowOf('startTime', 'endTime') },
  { type: 'DRIVERS', category: 'Driving', label: 'Driver activity', description: 'Per driver: vehicles driven, trips, distance, driving time and overspeeding (from card swipes and assignments).', icon: IdCardIcon, columns: DRIVERS },
  { type: 'IGNITION', category: 'Driving', label: 'Ignition on/off', description: 'Every ignition change with how long the previous state lasted.', icon: PowerIcon, columns: IGNITION, drill: windowOf('time', null, 15, 0) },
  { type: 'ALERTS', category: 'Events', label: 'Alerts', description: 'Alerts raised in the period with severity and status; filter by type.', icon: BellIcon, columns: ALERTS, drill: windowOf('occurredAt', null, 15, 0) },
  { type: 'EVENT_SUMMARY', category: 'Events', label: 'Event summary', description: 'How many of each alert type per vehicle, with first and last time.', icon: ListChecksIcon, columns: EVENT_SUMMARY },
  { type: 'GEOFENCE_VISITS', category: 'Geofences', label: 'Geofence visits', description: 'Entries and exits of geofences with time spent inside.', icon: HexagonIcon, columns: GEOFENCE_VISITS, drill: windowOf('enterTime', 'exitTime', 5) },
  { type: 'GEOFENCE_SUMMARY', category: 'Geofences', label: 'Geofence summary', description: 'Visits and total time inside per vehicle and geofence.', icon: ShapesIcon, columns: GEOFENCE_SUMMARY },
  { type: 'GEOFENCE_DISTANCE', category: 'Geofences', label: 'Geofence out-to-in distance', description: 'Km driven from leaving a geofence to entering the next one, with the trip on the map.', icon: RulerIcon, columns: GEOFENCE_DISTANCE },
  { type: 'POI_VISITS', category: 'Geofences', label: 'POI visits', description: "Arrivals and departures at points of interest (stops within a POI's radius).", icon: MapPinIcon, columns: POI_VISITS },
  { type: 'FUEL', category: 'Fuel', label: 'Fuel (sensor)', description: 'Per vehicle per day: start and end level, refills, drains, consumption and km/L (vehicles with a fuel sensor).', icon: FuelIcon, columns: FUEL },
  { type: 'FUEL_EVENTS', category: 'Fuel', label: 'Fuel refills & drains', description: 'Every detected refill and drain (possible fuel theft) with the level before and after.', icon: DropletOffIcon, columns: FUEL_EVENTS },
  { type: 'MILEAGE', category: 'Fuel log (manual)', label: 'Mileage (manual fuel entries)', description: 'Full-tank method from fuel fill-ups entered in Fuel & expenses: one row per run from a full tank to the next, with GPS km, litres, km per litre and fuel cost per km. No fuel sensor needed.', icon: NotebookPenIcon, columns: MILEAGE },
  { type: 'AC_DOOR', category: 'Sensors', label: 'AC / Door', description: 'Every AC on / off and door open / closed period with duration, distance and start / end address.', icon: SnowflakeIcon, columns: AC_DOOR },
  { type: 'AC_DOOR_DAILY', category: 'Sensors', label: 'AC / Door daily totals', description: 'Per vehicle per day: hours with AC on, AC on with the engine off, door openings and open time.', icon: DoorOpenIcon, columns: AC_DOOR_DAILY },
  { type: 'DEVICE_STATUS', category: 'Devices', label: 'Device status', description: 'Active, inactive, no-GPS and never-connected devices right now.', icon: ActivityIcon, columns: DEVICE_STATUS },
  { type: 'DOCUMENTS', category: 'Compliance', label: 'Documents & services', description: 'Document expiry and service status of every vehicle as of today (the date range is not used).', icon: FileCheck2Icon, columns: DOCUMENTS },
  { type: 'ATTENDANCE_DAILY', category: 'Staff attendance', label: 'Daily attendance', description: 'Each person, each day: shift, first in, last out, hours, late, early exit, overtime, location, selfie and corrections.', icon: CalendarCheckIcon, columns: ATTENDANCE_DAILY },
  { type: 'ATTENDANCE_SUMMARY', category: 'Staff attendance', label: 'Attendance summary', description: 'One line per person for the period: days present, late, half day and absent, attendance %, hours and overtime.', icon: CalendarCheckIcon, columns: ATTENDANCE_SUMMARY },
  { type: 'ATTENDANCE_PAYROLL', category: 'Staff attendance', label: 'Payroll', description: 'For salary processing: payable days, loss-of-pay days, late and early leave, worked and overtime hours per person. Also on the Developer API for payroll software.', icon: CalendarCheckIcon, columns: ATTENDANCE_PAYROLL },
  { type: 'ATTENDANCE_OUTINGS', category: 'Staff attendance', label: 'Time outside', description: 'Every time someone left the site during a shift: how long, official or personal, what they said and who decided.', icon: CalendarCheckIcon, columns: ATTENDANCE_OUTINGS },
  { type: 'ATTENDANCE_CORRECTIONS', category: 'Staff attendance', label: 'Attendance corrections', description: 'Days changed by hand: what was calculated, what it became, who changed it and why.', icon: CalendarCheckIcon, columns: ATTENDANCE_CORRECTIONS },
  { type: 'TRIP_PERFORMANCE', category: 'Routes & trips', label: 'Trip performance', description: 'Planned trips per route, driver or vehicle: completed, incomplete and cancelled trips, on-time stops (within 5 min), start and stop delays, skipped stops, planned vs actual km and deviations.', icon: CalendarClockIcon, columns: TRIP_PERFORMANCE },
  { type: 'PLANNED_TRIPS', category: 'Routes & trips', label: 'Planned trips', description: 'Every planned trip with route, vehicle, driver, status, planned and actual start and end, delay, stops done, skipped stops, deviations and distance.', icon: RouteIcon, columns: PLANNED_TRIPS, drill: windowOf('actualStart', 'actualEnd', 5) },
];

export const REPORT_DEF_MAP = Object.fromEntries(REPORT_DEFS.map((d) => [d.type, d])) as Record<ReportType, ReportTypeDef>;

/** Totals row values: API `totals[id]` first, else computed client-side per the column's `total`. */
export function computeTotals(columns: ReportColumn[], rows: Row[], apiTotals?: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of columns) {
    if (apiTotals && typeof apiTotals[c.id] === 'number') {
      out[c.id] = apiTotals[c.id];
      continue;
    }
    if (!c.total) continue;
    let acc = c.total === 'max' ? -Infinity : 0;
    let any = false;
    for (const r of rows) {
      const v = c.value(r);
      if (typeof v !== 'number') continue;
      any = true;
      acc = c.total === 'max' ? Math.max(acc, v) : acc + v;
    }
    if (any) out[c.id] = acc;
  }
  return out;
}

// Keep imported DTO names referenced for documentation of row shapes per type.
export type ReportRowTypes = { SUMMARY: SummaryReportRow; TRIPS: TripDto; STOPS: StopDto; IDLE: StopDto; ALERTS: AlertDto; GEOFENCE_VISITS: GeofenceVisitDto };

/** Utilisation as a percent with a small bar (moving share of the tracked time). */
function UtilisationCell({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="inline-flex items-center justify-end gap-2 tabular-nums">
      <span className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-muted sm:block" aria-hidden>
        <span className="block h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </span>
      {pct}%
    </span>
  );
}
