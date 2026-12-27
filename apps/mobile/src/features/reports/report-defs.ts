import {
  ALERT_TYPE_MAP,
  BATTERY_STATUS_META,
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
} from '@veetracer/shared';
import type { LucideIcon } from 'lucide-react-native';
import {
  ActivityIcon,
  BatteryMediumIcon,
  IndianRupeeIcon,
  FileCheck2Icon,
  BellIcon,
  CalendarCheckIcon,
  CalendarClockIcon,
  CirclePauseIcon,
  ClockIcon,
  CoffeeIcon,
  GaugeIcon,
  HexagonIcon,
  IdCardIcon,
  LayersIcon,
  ListChecksIcon,
  MapPinIcon,
  DoorOpenIcon,
  DropletOffIcon,
  SnowflakeIcon,
  FuelIcon,
  NotebookPenIcon,
  MapPinnedIcon,
  ParkingSquareIcon,
  PowerIcon,
  RouteIcon,
  RulerIcon,
  ShapesIcon,
  ShieldAlertIcon,
  SigmaIcon,
  TimerIcon,
} from 'lucide-react-native';
import { formatDateTime, humanize } from '@/lib/format';
import { i18n } from '@/lib/i18n';
import { poiCategoryLabel } from '@/features/pois/categories';
import { formatHm, periodLabel } from './report-format';
import { TRIP_SAFETY_HEADERS } from './trip-safety';

export type Row = Record<string, unknown>;
type Total = 'sum' | 'max';

export interface ReportColumn {
  id: string;
  header: string;
  /** Sort key (and CSV-like raw value). */
  value: (row: Row) => string | number | null;
  /** Display text when it differs from `value` (labels, badges on the web). */
  display?: (row: Row) => string | null;
  /** `time`: epoch ms value shown as date-time. */
  kind?: 'time';
  numeric?: boolean;
  /** How the totals row is filled when the API doesn't return `totals[id]`. */
  total?: Total;
  /** Formats numeric values (cells and totals). */
  format?: (v: number) => string;
  className?: string;
  /** Row cards and the totals card skip this field when it is 0 (e.g. the 15 violation counts of TRIP_SAFETY). */
  hideZero?: boolean;
}

export interface ReportTypeDef {
  type: ReportType;
  category: ReportCategory;
  label: string;
  description: string;
  icon: LucideIcon;
  columns: ReportColumn[];
}

const km = (v: number) => v.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const int = (v: number) => Math.round(v).toLocaleString();
const str = (k: string) => (r: Row) => (r[k] as string | null | undefined) ?? null;
const num = (k: string) => (r: Row) => (typeof r[k] === 'number' ? (r[k] as number) : null);
const time = (k: string) => (r: Row) => {
  const v = r[k] as string | null | undefined;
  return v ? Date.parse(v) : null;
};

/** Address, else "lat, lng" (addresses are filled when the report runs, as far as the lookup budget allows). */
const place = (addr: string, lat: string, lng: string) => (r: Row) => {
  const a = r[addr] as string | null | undefined;
  if (a) return a;
  return typeof r[lat] === 'number' && typeof r[lng] === 'number' ? `${(r[lat] as number).toFixed(5)}, ${(r[lng] as number).toFixed(5)}` : null;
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
};

const SUMMARY: ReportColumn[] = [
  vehicle,
  { id: 'plateNumber', header: 'Plate', value: str('plateNumber') },
  { id: 'branchName', header: 'Branch', value: str('branchName') },
  { id: 'period', header: 'Period', value: str('period'), display: (r) => periodLabel(r.period as string) },
  { id: 'distanceKm', header: 'Distance (km)', value: num('distanceKm'), numeric: true, total: 'sum', format: km },
  duration('runningSec', 'Running'),
  duration('idleSec', 'Idle'),
  duration('stopSec', 'Stopped'),
  duration('offlineSec', 'Offline'),
  duration('engineSec', 'Engine'),
  { id: 'tripCount', header: 'Trips', value: num('tripCount'), numeric: true, total: 'sum', format: int },
  { id: 'maxSpeedKph', header: 'Max (km/h)', value: num('maxSpeedKph'), numeric: true, total: 'max', format: int },
  { id: 'avgSpeedKph', header: 'Avg (km/h)', value: num('avgSpeedKph'), numeric: true, format: int },
  { id: 'overspeedCount', header: 'Overspeed', value: num('overspeedCount'), numeric: true, total: 'sum', format: int },
  { id: 'firstStart', header: 'First start', value: time('firstStart'), kind: 'time' },
  { id: 'lastStop', header: 'Last stop', value: time('lastStop'), kind: 'time' },
];

const TRIPS: ReportColumn[] = [
  vehicle,
  { id: 'startTime', header: 'Start', value: time('startTime'), kind: 'time' },
  { id: 'endTime', header: 'End', value: time('endTime'), kind: 'time' },
  duration('durationSec', 'Duration'),
  duration('idleSec', 'Idle'),
  { id: 'startAddress', header: 'From', value: place('startAddress', 'startLat', 'startLng') },
  { id: 'endAddress', header: 'To', value: place('endAddress', 'endLat', 'endLng') },
  { id: 'distanceKm', header: 'Distance (km)', value: num('distanceKm'), numeric: true, total: 'sum', format: km },
  { id: 'maxSpeedKph', header: 'Max (km/h)', value: num('maxSpeedKph'), numeric: true, total: 'max', format: int },
  { id: 'avgSpeedKph', header: 'Avg (km/h)', value: num('avgSpeedKph'), numeric: true, format: int },
];

/** TRIP_SAFETY: violations and score first, then the per-type counts (cards show non-zero ones); the card's button lists every occurrence. */
const TRIP_SAFETY: ReportColumn[] = [
  vehicle,
  { id: 'driverName', header: 'Driver', value: str('driverName') },
  { id: 'startTime', header: 'Start', value: time('startTime'), kind: 'time' },
  { id: 'endTime', header: 'End', value: time('endTime'), kind: 'time' },
  { id: 'violations', header: 'Violations', value: num('total'), numeric: true, total: 'sum', format: int },
  { id: 'score', header: 'Score', value: num('score'), numeric: true, format: int },
  { id: 'distanceKm', header: 'Distance (km)', value: num('distanceKm'), numeric: true, total: 'sum', format: km },
  { id: 'startAddress', header: 'From', value: place('startAddress', 'startLat', 'startLng') },
  { id: 'endAddress', header: 'To', value: place('endAddress', 'endLat', 'endLng') },
  ...TRIP_SAFETY_TYPES.map(
    (type): ReportColumn => ({
      id: type,
      header: TRIP_SAFETY_HEADERS[type],
      value: (r) => (r.counts as Record<string, number> | undefined)?.[type] ?? 0,
      numeric: true,
      total: 'sum',
      format: int,
      hideZero: true,
    }),
  ),
];

const STOPS: ReportColumn[] = [
  vehicle,
  { id: 'startTime', header: 'Start', value: time('startTime'), kind: 'time' },
  { id: 'endTime', header: 'End', value: time('endTime'), kind: 'time' },
  duration('durationSec', 'Duration'),
  {
    id: 'ignitionOn',
    header: 'Type',
    value: (r) => (r.ignitionOn ? 'Idle' : 'Parked'),
    display: (r) => (r.ignitionOn ? i18n.t('Idle') : i18n.t('Parked')),
  },
  { id: 'address', header: 'Location', value: place('address', 'lat', 'lng') },
  { id: 'poiName', header: 'POI', value: str('poiName') },
];

const onOff = (on: boolean | null) => (on === null ? null : on ? i18n.t('On') : i18n.t('Off'));

const ALERTS: ReportColumn[] = [
  { id: 'occurredAt', header: 'Time', value: time('occurredAt'), kind: 'time' },
  vehicle,
  { id: 'type', header: 'Type', value: (r) => ALERT_TYPE_MAP[r.type as AlertDto['type']]?.label ?? (r.type as string), display: (r) => i18n.t(ALERT_TYPE_MAP[r.type as AlertDto['type']]?.label ?? (r.type as string)) },
  {
    id: 'severity',
    header: 'Severity',
    value: (r) => ['INFO', 'WARNING', 'CRITICAL'].indexOf(r.severity as string),
    display: (r) => i18n.t(humanize(r.severity as string)),
  },
  { id: 'message', header: 'Message', value: str('message') },
  { id: 'address', header: 'Location', value: place('address', 'lat', 'lng') },
  { id: 'status', header: 'Status', value: str('status'), display: (r) => i18n.t(humanize(r.status as string)) },
];

const GEOFENCE_VISITS: ReportColumn[] = [
  vehicle,
  { id: 'geofenceName', header: 'Geofence', value: str('geofenceName') },
  { id: 'enterTime', header: 'Entered', value: time('enterTime'), kind: 'time' },
  { id: 'exitTime', header: 'Exited', value: time('exitTime'), kind: 'time', display: (r) => (r.exitTime ? null : i18n.t('Inside')) },
  duration('durationSec', 'Duration'),
];

const POI_VISITS: ReportColumn[] = [
  vehicle,
  { id: 'poiName', header: 'POI', value: str('poiName') },
  { id: 'category', header: 'Category', value: str('category'), display: (r) => (r.category ? poiCategoryLabel(r.category as string) : null) },
  { id: 'arrival', header: 'Arrival', value: time('arrival'), kind: 'time' },
  { id: 'departure', header: 'Departure', value: time('departure'), kind: 'time' },
  duration('durationSec', 'Duration'),
  { id: 'distanceM', header: 'Distance (m)', value: num('distanceM'), numeric: true, format: (v) => Math.round(v).toLocaleString() },
  { id: 'ignitionOn', header: 'Engine', value: (r) => (r.ignitionOn ? 1 : 0), display: (r) => onOff(r.ignitionOn as boolean) },
  { id: 'address', header: 'Location', value: place('address', 'lat', 'lng') },
];

const plate: ReportColumn = { id: 'plateNumber', header: 'Plate', value: str('plateNumber') };
const branch: ReportColumn = { id: 'branchName', header: 'Branch', value: str('branchName') };
const periodCol: ReportColumn = { id: 'period', header: 'Period', value: str('period'), display: (r) => periodLabel(r.period as string) };
const kmCol = (id = 'distanceKm', total: Total | undefined = 'sum'): ReportColumn => ({ id, header: 'Distance (km)', value: num(id), numeric: true, total, format: km });
const count = (id: string, header: string, total: Total | undefined = 'sum'): ReportColumn => ({ id, header, value: num(id), numeric: true, total, format: int });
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
  { id: 'firstStart', header: 'First start', value: time('firstStart'), kind: 'time' },
  { id: 'lastStop', header: 'Last stop', value: time('lastStop'), kind: 'time' },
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


const IDLE_COST: ReportColumn[] = [
  vehicle,
  plate,
  periodCol,
  duration('idleSec', 'Idle'),
  { id: 'litres', header: 'Fuel wasted (L)', value: num('litres'), numeric: true, total: 'sum', format: (v) => v.toFixed(2) },
  { id: 'pricePerL', header: 'Price / L', value: num('pricePerL'), numeric: true, display: (r) => `₹${(r.pricePerL as number).toFixed(2)}${r.priceSource === 'FUEL_LOG' ? '' : ' *'}` },
  { id: 'rupees', header: 'Cost', value: num('rupees'), numeric: true, total: 'sum', format: (v) => `₹${Math.round(v).toLocaleString('en-IN')}` },
];

const BATTERY_HEALTH: ReportColumn[] = [
  vehicle,
  plate,
  { id: 'status', header: 'Battery', value: str('status'), display: (r) => i18n.t(BATTERY_STATUS_META[r.status as BatteryStatus]?.label ?? (r.status as string)) },
  optNum('restV', 'Resting (V)', 2),
  optNum('chargeV', 'Charging (V)', 2),
  optNum('trendV', 'Change (V)', 2),
  { id: 'advice', header: 'What to do', value: str('advice'), display: (r) => batteryReasons(r as unknown as BatteryHealthReportRow, (k: string, v?: Record<string, string | number>) => i18n.t(k, v)).join('\n') },
];

const POSITIONS: ReportColumn[] = [
  { id: 'fixTime', header: 'GPS time', value: time('fixTime'), kind: 'time' },
  { id: 'serverTime', header: 'Received', value: time('serverTime'), kind: 'time' },
  { id: 'lat', header: 'Location', value: coordValue('lat', 'lng') },
  { id: 'address', header: 'Address', value: str('address') },
  { id: 'speedKph', header: 'km/h', value: num('speedKph'), numeric: true, total: 'max', format: int },
  count('course', 'Course', undefined),
  count('satellites', 'Sats', undefined),
  { id: 'valid', header: 'Fix', value: (r) => (r.valid ? 1 : 0), display: (r) => (r.valid ? i18n.t('Valid') : i18n.t('No fix')) },
  { id: 'ignition', header: 'Ignition', value: (r) => (r.ignition === null ? null : r.ignition ? 1 : 0), display: (r) => onOff(r.ignition as boolean | null) },
  optNum('extVoltage', 'Ext. V', 2),
  optNum('batteryLevel', 'Battery %', 0),
  optNum('gsmSignal', 'GSM', 0),
  optNum('odometerKm', 'Odometer (km)', 1),
  { id: 'alarm', header: 'Alarm', value: str('alarm'), display: (r) => (r.alarm ? i18n.t(humanize(r.alarm as string)) : null) },
  { id: 'flags', header: 'Flags', value: str('flags') },
];

const OVERSPEED: ReportColumn[] = [
  vehicle,
  plate,
  { id: 'startTime', header: 'Start', value: time('startTime'), kind: 'time' },
  { id: 'endTime', header: 'End', value: time('endTime'), kind: 'time' },
  duration('durationSec', 'Duration'),
  count('limitKph', 'Limit (km/h)', undefined),
  {
    id: 'maxSpeedKph',
    header: 'Max (km/h)',
    value: num('maxSpeedKph'),
    numeric: true,
    total: 'max',
    format: int,
  },
  count('avgSpeedKph', 'Avg (km/h)', undefined),
  { id: 'address', header: 'Peak at', value: place('address', 'lat', 'lng') },
];

const IGNITION: ReportColumn[] = [
  vehicle,
  plate,
  { id: 'time', header: 'Time', value: time('time'), kind: 'time' },
  { id: 'state', header: 'Ignition', value: str('state'), display: (r) => onOff(r.state === 'ON') },
  duration('previousStateSec', 'Previous state for', undefined),
  { id: 'address', header: 'Location', value: place('address', 'lat', 'lng') },
];

const CONTINUOUS_DRIVING: ReportColumn[] = [
  vehicle,
  plate,
  { id: 'startTime', header: 'Start', value: time('startTime'), kind: 'time' },
  { id: 'endTime', header: 'End', value: time('endTime'), kind: 'time' },
  duration('drivingSec', 'Driving'),
  duration('spanSec', 'Span', undefined),
  duration('longestBreakSec', 'Longest break', undefined),
  count('trips', 'Trips', undefined),
  kmCol(),
  { id: 'startAddress', header: 'From', value: place('startAddress', 'startLat', 'startLng') },
  { id: 'endAddress', header: 'To', value: place('endAddress', 'endLat', 'endLng') },
];

const EVENT_SUMMARY: ReportColumn[] = [
  vehicle,
  plate,
  { id: 'type', header: 'Event', value: (r) => ALERT_TYPE_MAP[r.type as AlertDto['type']]?.label ?? (r.type as string), display: (r) => i18n.t(ALERT_TYPE_MAP[r.type as AlertDto['type']]?.label ?? (r.type as string)) },
  count('count', 'Count'),
  count('criticalCount', 'Critical'),
  { id: 'firstAt', header: 'First', value: time('firstAt'), kind: 'time' },
  { id: 'lastAt', header: 'Last', value: time('lastAt'), kind: 'time' },
];

const DRIVERS: ReportColumn[] = [
  { id: 'driverName', header: 'Driver', value: str('driverName') },
  { id: 'employeeId', header: 'Employee ID', value: str('employeeId') },
  { id: 'vehicles', header: 'Vehicles', value: str('vehicles') },
  count('tripCount', 'Trips'),
  kmCol(),
  duration('drivingSec', 'Driving'),
  count('overspeedCount', 'Overspeed'),
  count('sessions', 'Sessions'),
  count('maxSpeedKph', 'Max (km/h)', 'max'),
  { id: 'firstStart', header: 'First start', value: time('firstStart'), kind: 'time' },
  { id: 'lastEnd', header: 'Last end', value: time('lastEnd'), kind: 'time', display: (r) => (r.lastEnd ? null : i18n.t('Driving now')) },
];

const km2 = (v: number) => v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const GEOFENCE_DISTANCE: ReportColumn[] = [
  vehicle,
  plate,
  { id: 'fromGeofenceName', header: 'From geofence', value: str('fromGeofenceName') },
  { id: 'outTime', header: 'Out time', value: time('outTime'), kind: 'time' },
  { id: 'toGeofenceName', header: 'To geofence', value: str('toGeofenceName') },
  { id: 'inTime', header: 'In time', value: time('inTime'), kind: 'time', display: (r) => (r.inTime ? null : i18n.t('Not yet')) },
  duration('travelSec', 'Travel time'),
  { id: 'distanceKm', header: 'Distance (km)', value: num('distanceKm'), numeric: true, total: 'sum', format: km2 },
];

const GEOFENCE_SUMMARY: ReportColumn[] = [
  vehicle,
  { id: 'geofenceName', header: 'Geofence', value: str('geofenceName') },
  count('visits', 'Visits'),
  duration('insideSec', 'Time inside'),
  duration('avgVisitSec', 'Avg visit', undefined),
  { id: 'firstEnter', header: 'First entry', value: time('firstEnter'), kind: 'time' },
  { id: 'lastExit', header: 'Last exit', value: time('lastExit'), kind: 'time', display: (r) => (r.lastExit ? null : i18n.t('Inside')) },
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
    display: (r) => i18n.t(DEVICE_STATUS_META[r.status as string]?.label ?? (r.status as string)),
  },
  { id: 'uniqueId', header: 'IMEI', value: str('uniqueId') },
  { id: 'model', header: 'Model', value: str('model') },
  { id: 'lastSeenAt', header: 'Last data', value: time('lastSeenAt'), kind: 'time' },
  { id: 'lastFixTime', header: 'Last GPS fix', value: time('lastFixTime'), kind: 'time' },
  duration('inactiveSec', 'No data for', undefined),
  optNum('batteryLevel', 'Battery %', 0),
  optNum('extVoltage', 'Ext. V', 2),
  { id: 'address', header: 'Last location', value: place('address', 'lat', 'lng') },
];

export const DOCUMENT_REPORT_STATUS_LABELS: Record<string, string> = {
  VALID: 'Valid',
  EXPIRING: 'Expiring soon',
  EXPIRED: 'Expired',
  NO_EXPIRY: 'No expiry date',
  OK: 'OK',
  DUE_SOON: 'Due soon',
  OVERDUE: 'Overdue',
};

const DOCUMENTS: ReportColumn[] = [
  { id: 'vehicle', header: 'Vehicle', value: str('vehicle') },
  { id: 'driver', header: 'Driver', value: str('driver') },
  { id: 'kind', header: 'Type', value: str('kind'), display: (r) => (r.kind === 'SERVICE' ? i18n.t('Service') : i18n.t('Document')) },
  { id: 'item', header: 'Item', value: str('item'), display: (r) => (r.kind === 'SERVICE' ? (r.item as string) : i18n.t(r.item as string)) },
  { id: 'number', header: 'Number', value: str('number') },
  { id: 'dueOn', header: 'Expires / due on', value: str('dueOn') },
  { id: 'dueOdometerKm', header: 'Due at (km)', value: num('dueOdometerKm'), numeric: true, format: int },
  { id: 'daysLeft', header: 'Days left', value: num('daysLeft'), numeric: true, format: int },
  { id: 'kmLeft', header: 'Km left', value: num('kmLeft'), numeric: true, format: int },
  { id: 'status', header: 'Status', value: str('status'), display: (r) => i18n.t(DOCUMENT_REPORT_STATUS_LABELS[r.status as string] ?? (r.status as string)) },
];

const litres = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 1 });
const litresCol = (id: string, header: string, total?: Total): ReportColumn => ({ id, header, value: num(id), numeric: true, total, format: litres });

const FUEL: ReportColumn[] = [
  vehicle,
  { id: 'day', header: 'Day', value: str('day') },
  litresCol('startL', 'Start (L)'),
  litresCol('endL', 'End (L)'),
  count('refills', 'Refills'),
  litresCol('refillL', 'Refilled (L)', 'sum'),
  count('drains', 'Drains'),
  litresCol('drainL', 'Drained (L)', 'sum'),
  litresCol('consumptionL', 'Consumed (L)', 'sum'),
  kmCol(),
  { id: 'kmPerL', header: 'km/L', value: num('kmPerL'), numeric: true, format: (v) => v.toFixed(2) },
  { id: 'lPer100Km', header: 'L/100 km', value: num('lPer100Km'), numeric: true, format: (v) => v.toFixed(1) },
];

const rupees = (v: number) => `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const rupeeCol = (id: string, header: string, total?: Total): ReportColumn => ({ id, header, value: num(id), numeric: true, total, format: rupees });

/** Manual calculation from fuel fill-ups entered in Fuel & expenses; separate from the fuel-sensor FUEL report. */
const MILEAGE: ReportColumn[] = [
  vehicle,
  { id: 'toAt', header: 'To (full tank)', value: time('toAt') },
  count('fillUps', 'Fill-ups'),
  litresCol('litres', 'Litres', 'sum'),
  rupeeCol('fuelCost', 'Fuel cost', 'sum'),
  kmCol(),
  { id: 'kmPerL', header: 'Mileage (km/L)', value: num('kmPerL'), numeric: true, format: (v) => v.toFixed(1) },
  rupeeCol('costPerKm', 'Fuel cost / km'),
];

const FUEL_EVENTS: ReportColumn[] = [
  vehicle,
  { id: 'type', header: 'Event', value: str('type'), display: (r) => (r.type === 'REFILL' ? i18n.t('Refill') : i18n.t('Drain')) },
  { id: 'startTime', header: 'Start', value: time('startTime'), kind: 'time' },
  { id: 'endTime', header: 'End', value: time('endTime'), kind: 'time' },
  litresCol('litresBefore', 'Before (L)'),
  litresCol('litresAfter', 'After (L)'),
  { id: 'deltaL', header: 'Change (L)', value: (r) => (r.type === 'REFILL' ? (r.deltaL as number) : -(r.deltaL as number)), numeric: true, format: (v) => (v > 0 ? `+${litres(v)}` : litres(v)) },
  { id: 'address', header: 'Location', value: place('address', 'lat', 'lng') },
];

const ioStatus = (r: Row) => (r.kind === 'AC' ? (r.on ? 'On' : 'Off') : r.on ? 'Open' : 'Closed');

const AC_DOOR: ReportColumn[] = [
  vehicle,
  { id: 'kind', header: 'Sensor', value: (r) => (r.kind === 'AC' ? 'AC' : 'Door'), display: (r) => (r.kind === 'AC' ? i18n.t('AC') : i18n.t('Door')) },
  { id: 'on', header: 'Status', value: ioStatus, display: (r) => i18n.t(ioStatus(r)) },
  { id: 'startTime', header: 'Start', value: time('startTime'), kind: 'time' },
  { id: 'endTime', header: 'End', value: time('endTime'), kind: 'time' },
  duration('durationSec', 'Duration', undefined),
  duration('engineOffSec', 'Engine off', undefined),
  kmCol('distanceKm', undefined),
  { id: 'startAddress', header: 'Start address', value: place('startAddress', 'startLat', 'startLng') },
  { id: 'endAddress', header: 'End address', value: place('endAddress', 'endLat', 'endLng') },
];

const AC_DOOR_DAILY: ReportColumn[] = [
  vehicle,
  { id: 'day', header: 'Day', value: str('day') },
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
const staffName: ReportColumn = { id: 'name', header: 'Staff', value: str('name') };
const staffId: ReportColumn = { id: 'employeeId', header: 'Staff ID', value: str('employeeId') };
const staffBranch: ReportColumn = { id: 'branch', header: 'Branch', value: str('branch') };

const ATTENDANCE_DAILY: ReportColumn[] = [
  { id: 'day', header: 'Date', value: str('day') },
  staffName,
  staffId,
  staffBranch,
  { id: 'shift', header: 'Shift', value: str('shift') },
  { id: 'status', header: 'Status', value: words('status') },
  { id: 'firstIn', header: 'First in', value: time('firstIn'), kind: 'time' },
  { id: 'lastOut', header: 'Last out', value: time('lastOut'), kind: 'time' },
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
  { id: 'leftAt', header: 'Left', value: time('leftAt'), kind: 'time' },
  { id: 'returnedAt', header: 'Returned', value: time('returnedAt'), kind: 'time' },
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
  { id: 'correctedAt', header: 'Corrected at', value: time('correctedAt'), kind: 'time' },
];

const pct1 = (v: number) => `${Number.isInteger(v) ? v : v.toFixed(1)}%`;
const min1 = (v: number) => v.toFixed(1);
/** "done / total" shown; sorts and totals by the first number. */
const ofCol = (id: string, totalId: string, header: string): ReportColumn => ({
  id,
  header,
  value: num(id),
  display: (r) => `${int(Number(r[id] ?? 0))} / ${int(Number(r[totalId] ?? 0))}`,
  numeric: true,
  total: 'sum',
  format: int,
});

/** First column header per grouping of the trip performance report. */
export const TRIP_PERFORMANCE_GROUP_HEADER: Record<TripPerformanceGroupBy, string> = { ROUTE: 'Route', DRIVER: 'Driver', VEHICLE: 'Vehicle' };

const TRIP_PERFORMANCE: ReportColumn[] = [
  { id: 'groupName', header: 'Route', value: str('groupName') },
  count('trips', 'Trips'),
  count('completed', 'Completed'),
  count('incomplete', 'Incomplete'),
  count('cancelled', 'Cancelled'),
  { id: 'onTimePct', header: 'On time %', value: num('onTimePct'), numeric: true, format: pct1 },
  ofCol('onTimeStops', 'ratedStops', 'Stops on time'),
  { id: 'avgStartDelayMin', header: 'Avg start delay (min)', value: num('avgStartDelayMin'), numeric: true, format: min1 },
  { id: 'avgStopDelayMin', header: 'Avg stop delay (min)', value: num('avgStopDelayMin'), numeric: true, format: min1 },
  count('skippedStops', 'Skipped stops'),
  { id: 'plannedKm', header: 'Planned km', value: num('plannedKm'), numeric: true, total: 'sum', format: km },
  { id: 'actualKm', header: 'Actual km', value: num('actualKm'), numeric: true, total: 'sum', format: km },
  count('deviations', 'Deviations'),
];

const PLANNED_TRIPS: ReportColumn[] = [
  { id: 'routeName', header: 'Route', value: str('routeName') },
  vehicle,
  plate,
  { id: 'driverName', header: 'Driver', value: str('driverName') },
  { id: 'status', header: 'Status', value: words('status') },
  { id: 'plannedStart', header: 'Planned start', value: time('plannedStart'), kind: 'time' },
  { id: 'actualStart', header: 'Actual start', value: time('actualStart'), kind: 'time' },
  { id: 'plannedEnd', header: 'Planned end', value: time('plannedEnd'), kind: 'time' },
  { id: 'actualEnd', header: 'Actual end', value: time('actualEnd'), kind: 'time' },
  { id: 'startDelayMin', header: 'Start delay (min)', value: num('startDelayMin'), numeric: true, format: min1 },
  { id: 'delayMin', header: 'Delay (min)', value: num('delayMin'), numeric: true, format: min1 },
  ofCol('stopsDone', 'stopCount', 'Stops done'),
  count('skippedStops', 'Skipped'),
  count('deviationCount', 'Deviations'),
  { id: 'plannedKm', header: 'Planned km', value: num('plannedKm'), numeric: true, total: 'sum', format: km },
  kmCol('distanceKm'),
];

/** Columns for a report result: the trip performance report names its first column after the grouping. */
export function columnsForResult(def: ReportTypeDef, groupBy?: TripPerformanceGroupBy): ReportColumn[] {
  if (def.type !== 'TRIP_PERFORMANCE' || !groupBy) return def.columns;
  return def.columns.map((c, i) => (i === 0 ? { ...c, header: TRIP_PERFORMANCE_GROUP_HEADER[groupBy] } : c));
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
  { type: 'TRIPS', category: 'Activity', label: 'Trips', description: 'Every trip with start/end, duration, distance and speeds.', icon: RouteIcon, columns: TRIPS },
  { type: 'STOPS', category: 'Activity', label: 'Stops', description: 'Parked and idle stops with location and duration.', icon: ParkingSquareIcon, columns: STOPS },
  { type: 'HALT', category: 'Activity', label: 'Halts', description: 'Long stoppages with the engine off (default 30 min or more).', icon: CirclePauseIcon, columns: STOPS },
  { type: 'POSITIONS', category: 'Activity', label: 'Positions', description: 'Raw GPS points of one vehicle (up to 7 days): speed, ignition, power.', icon: MapPinnedIcon, columns: POSITIONS },
  { type: 'IDLE', category: 'Driving', label: 'Idling', description: 'Stops with the engine running — fuel wasted while stationary.', icon: ClockIcon, columns: STOPS },
  { type: 'OVERSPEED', category: 'Driving', label: 'Over-speed', description: "Speeding episodes above each vehicle's limit with peak speed and duration.", icon: GaugeIcon, columns: OVERSPEED },
  { type: 'TRIP_SAFETY', category: 'Driving', label: 'Trip safety & violations', description: 'Every trip with how many seat belt, phone, fatigue, distraction, collision, lane, too-close, blind spot, overspeed, harsh driving and SOS violations happened, a safety score, and where and when each one occurred (with clips).', icon: ShieldAlertIcon, columns: TRIP_SAFETY },
  { type: 'CONTINUOUS_DRIVING', category: 'Driving', label: 'Continuous driving', description: 'Driving stretches without a proper break (default 4 h / 15 min rule).', icon: CoffeeIcon, columns: CONTINUOUS_DRIVING },
  { type: 'DRIVERS', category: 'Driving', label: 'Driver activity', description: 'Per driver: vehicles driven, trips, distance, driving time and overspeeding.', icon: IdCardIcon, columns: DRIVERS },
  { type: 'IGNITION', category: 'Driving', label: 'Ignition on/off', description: 'Every ignition change with how long the previous state lasted.', icon: PowerIcon, columns: IGNITION },
  { type: 'ALERTS', category: 'Events', label: 'Alerts', description: 'Alerts raised in the period with severity and status; filter by type.', icon: BellIcon, columns: ALERTS },
  { type: 'EVENT_SUMMARY', category: 'Events', label: 'Event summary', description: 'How many of each alert type per vehicle, with first and last time.', icon: ListChecksIcon, columns: EVENT_SUMMARY },
  { type: 'GEOFENCE_VISITS', category: 'Geofences', label: 'Geofence visits', description: 'Entries and exits of geofences with time spent inside.', icon: HexagonIcon, columns: GEOFENCE_VISITS },
  { type: 'GEOFENCE_SUMMARY', category: 'Geofences', label: 'Geofence summary', description: 'Visits and total time inside per vehicle and geofence.', icon: ShapesIcon, columns: GEOFENCE_SUMMARY },
  { type: 'GEOFENCE_DISTANCE', category: 'Geofences', label: 'Geofence out-to-in distance', description: 'Km driven from leaving a geofence to entering the next one.', icon: RulerIcon, columns: GEOFENCE_DISTANCE },
  { type: 'POI_VISITS', category: 'Geofences', label: 'POI visits', description: "Arrivals and departures at points of interest (stops within a POI's radius).", icon: MapPinIcon, columns: POI_VISITS },
  { type: 'IDLE_COST', category: 'Fuel', label: 'Idle cost (₹)', description: 'Idle time (engine on, standing) turned into litres and rupees per vehicle: price from the latest fuel bill, else ₹100 / L.', icon: IndianRupeeIcon, columns: IDLE_COST },
  { type: 'BATTERY_HEALTH', category: 'Devices', label: 'Battery health', description: 'Vehicle battery and charging check from the tracker voltage: weak, replace soon, not charging or overcharging (up to 31 days).', icon: BatteryMediumIcon, columns: BATTERY_HEALTH },
  { type: 'FUEL', category: 'Fuel', label: 'Fuel (sensor)', description: 'Per vehicle per day: start and end level, refills, drains, consumption and km/L (vehicles with a fuel sensor).', icon: FuelIcon, columns: FUEL },
  { type: 'FUEL_EVENTS', category: 'Fuel', label: 'Fuel refills & drains', description: 'Every detected refill and drain (possible fuel theft) with the level before and after.', icon: DropletOffIcon, columns: FUEL_EVENTS },
  { type: 'MILEAGE', category: 'Fuel log (manual)', label: 'Mileage (manual fuel entries)', description: 'Full-tank method from fuel fill-ups entered in Fuel & expenses: one row per run from a full tank to the next, with GPS km, litres, km per litre and fuel cost per km. No fuel sensor needed.', icon: NotebookPenIcon, columns: MILEAGE },
  { type: 'AC_DOOR', category: 'Sensors', label: 'AC / Door', description: 'Every AC on / off and door open / closed period with duration, distance and start / end address.', icon: SnowflakeIcon, columns: AC_DOOR },
  { type: 'AC_DOOR_DAILY', category: 'Sensors', label: 'AC / Door daily totals', description: 'Per vehicle per day: hours with AC on, AC on with the engine off, door openings and open time.', icon: DoorOpenIcon, columns: AC_DOOR_DAILY },
  { type: 'DEVICE_STATUS', category: 'Devices', label: 'Device status', description: 'Active, inactive, no-GPS and never-connected devices right now.', icon: ActivityIcon, columns: DEVICE_STATUS },
  { type: 'DOCUMENTS', category: 'Compliance', label: 'Documents & services', description: 'Document expiry and service status of every vehicle as of today.', icon: FileCheck2Icon, columns: DOCUMENTS },
  { type: 'ATTENDANCE_DAILY', category: 'Staff attendance', label: 'Daily attendance', description: 'Each person, each day: shift, first in, last out, hours, late, early exit, overtime, location, selfie and corrections.', icon: CalendarCheckIcon, columns: ATTENDANCE_DAILY },
  { type: 'ATTENDANCE_SUMMARY', category: 'Staff attendance', label: 'Attendance summary', description: 'One line per person for the period: days present, late, half day and absent, attendance %, hours and overtime.', icon: CalendarCheckIcon, columns: ATTENDANCE_SUMMARY },
  { type: 'ATTENDANCE_PAYROLL', category: 'Staff attendance', label: 'Payroll', description: 'For salary processing: payable days, loss-of-pay days, late and early leave, worked and overtime hours per person. Also on the Developer API for payroll software.', icon: CalendarCheckIcon, columns: ATTENDANCE_PAYROLL },
  { type: 'ATTENDANCE_OUTINGS', category: 'Staff attendance', label: 'Time outside', description: 'Every time someone left the site during a shift: how long, official or personal, what they said and who decided.', icon: CalendarCheckIcon, columns: ATTENDANCE_OUTINGS },
  { type: 'ATTENDANCE_CORRECTIONS', category: 'Staff attendance', label: 'Attendance corrections', description: 'Days changed by hand: what was calculated, what it became, who changed it and why.', icon: CalendarCheckIcon, columns: ATTENDANCE_CORRECTIONS },
  { type: 'TRIP_PERFORMANCE', category: 'Routes & trips', label: 'Trip performance', description: 'Planned trips per route, driver or vehicle: completed, incomplete and cancelled trips, on-time stops (within 5 min), start and stop delays, skipped stops, planned vs actual km and deviations.', icon: CalendarClockIcon, columns: TRIP_PERFORMANCE },
  { type: 'PLANNED_TRIPS', category: 'Routes & trips', label: 'Planned trips', description: 'Every planned trip with route, vehicle, driver, status, planned and actual start and end, delay, stops done, skipped stops, deviations and distance.', icon: RouteIcon, columns: PLANNED_TRIPS },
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

/** Text shown for a cell (mobile renders reports as cards of label/value pairs). */
export function cellText(c: ReportColumn, r: Row): string {
  const shown = c.display?.(r);
  if (shown !== undefined && shown !== null) return shown;
  const v = c.value(r);
  if (v === null || v === undefined || v === '') return '—';
  if (c.kind === 'time' && typeof v === 'number') return formatDateTime(new Date(v).toISOString());
  if (typeof v === 'number') return c.format ? c.format(v) : v.toLocaleString();
  return String(v);
}
