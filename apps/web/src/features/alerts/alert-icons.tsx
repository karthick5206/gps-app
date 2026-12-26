import { ALERT_TYPE_MAP, type AlertSeverity, type AlertTypeCode } from '@veetracer/shared';
import {
  CalendarCheckIcon,
  AirVentIcon,
  ArrowDownToDotIcon,
  DoorClosedIcon,
  DoorOpenIcon,
  SnowflakeIcon,
  BatteryLowIcon,
  BatteryWarningIcon,
  BellIcon,
  CameraOffIcon,
  CarFrontIcon,
  CigaretteIcon,
  ClockAlertIcon,
  CalendarClockIcon,
  FlagIcon,
  MapPinXIcon,
  RouteOffIcon,
  CloudAlertIcon,
  DropletOffIcon,
  EyeOffIcon,
  FileClockIcon,
  FileXIcon,
  FuelIcon,
  GaugeIcon,
  HourglassIcon,
  KeyRoundIcon,
  LogInIcon,
  LogOutIcon,
  MapPinnedIcon,
  MapPinOffIcon,
  MoveHorizontalIcon,
  OctagonAlertIcon,
  OctagonMinusIcon,
  CornerUpRightIcon,
  PowerIcon,
  PowerOffIcon,
  ScanEyeIcon,
  ShieldAlertIcon,
  ShieldQuestionIcon,
  SignalLowIcon,
  SirenIcon,
  TruckIcon,
  LocateOffIcon,
  VibrateIcon,
  SmartphoneIcon,
  TimerIcon,
  UnplugIcon,
  UserXIcon,
  CardSimIcon,
  WifiIcon,
  WifiOffIcon,
  WrenchIcon,
  type LucideIcon,
  BriefcaseIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { SEVERITY_COLOR, SEVERITY_LABEL } from './severity';

/** One recognisable glyph per alert type; the colour comes from the severity. */
export const ALERT_ICON: Record<AlertTypeCode, LucideIcon> = {
  OVERSPEED: GaugeIcon,
  IDLING: HourglassIcon,
  IGNITION_ON: KeyRoundIcon,
  IGNITION_OFF: PowerOffIcon,
  GEOFENCE_ENTER: LogInIcon,
  GEOFENCE_EXIT: LogOutIcon,
  GEOFENCE_STAY: TimerIcon,
  GEOFENCE_OVERSPEED: MapPinnedIcon,
  POWER_CUT: UnplugIcon,
  SOS: SirenIcon,
  FIELD_JOB: BriefcaseIcon,
  LOW_BATTERY: BatteryLowIcon,
  DEVICE_OFFLINE: WifiOffIcon,
  DEVICE_ONLINE: WifiIcon,
  SIM_CHANGED: CardSimIcon,
  TRACKER_DEVICE_CHANGED: SmartphoneIcon,
  TRACKER_STOPPED: PowerOffIcon,
  TRACKER_STARTED: PowerIcon,
  SAFE_CHECKIN: PowerIcon,
  TRACKER_REACTIVATED: SmartphoneIcon,
  GPS_LOST: MapPinOffIcon,
  GSM_WEAK: SignalLowIcon,
  DATA_DELAYED: CloudAlertIcon,
  CLOCK_ERROR: ClockAlertIcon,
  POWER_LOW: BatteryWarningIcon,
  DEVICE_TAMPER: ShieldAlertIcon,
  UNKNOWN_ALARM: ShieldQuestionIcon,
  GPS_FAULT: LocateOffIcon,
  VIBRATION: VibrateIcon,
  DRIVER_FATIGUE: EyeOffIcon,
  DRIVER_PHONE: SmartphoneIcon,
  DRIVER_SMOKING: CigaretteIcon,
  DRIVER_DISTRACTED: ScanEyeIcon,
  DRIVER_ABSENT: UserXIcon,
  SEATBELT_OFF: UserXIcon,
  DRIVER_CAMERA_OTHER: UserXIcon,
  DRIVER_CHANGED: ScanEyeIcon,
  ROAD_CAMERA_OTHER: CarFrontIcon,
  BLIND_SPOT: CarFrontIcon,
  FORWARD_COLLISION_WARNING: CarFrontIcon,
  LANE_DEPARTURE: MoveHorizontalIcon,
  TAILGATING: ArrowDownToDotIcon,
  CAMERA_FAULT: CameraOffIcon,
  CRASH: OctagonAlertIcon,
  TOWING: TruckIcon,
  PARKING_BREACH: TruckIcon,
  ATTENDANCE_NOT_ARRIVED: LogOutIcon,
  ATTENDANCE_ABSENT: LogOutIcon,
  ATTENDANCE_LEFT_SITE: LogOutIcon,
  ATTENDANCE_STILL_OUT: LogOutIcon,
  ATTENDANCE_REQUEST: CalendarCheckIcon,
  HARSH_ACCELERATION: GaugeIcon,
  HARSH_BRAKING: OctagonMinusIcon,
  HARSH_CORNERING: CornerUpRightIcon,
  DOCUMENT_EXPIRING: FileClockIcon,
  DOCUMENT_EXPIRED: FileXIcon,
  SERVICE_DUE: WrenchIcon,
  FUEL_DRAIN: DropletOffIcon,
  FUEL_REFILL: FuelIcon,
  AC_ON: SnowflakeIcon,
  AC_OFF: SnowflakeIcon,
  AC_ON_ENGINE_OFF: AirVentIcon,
  DOOR_OPEN: DoorOpenIcon,
  DOOR_CLOSED: DoorClosedIcon,
  DOOR_OPEN_WHILE_MOVING: DoorOpenIcon,
  ROUTE_DEVIATION: RouteOffIcon,
  TRIP_STOP_LATE: ClockAlertIcon,
  TRIP_STOP_SKIPPED: MapPinXIcon,
  TRIP_NOT_STARTED: CalendarClockIcon,
  TRIP_COMPLETED: FlagIcon,
};

export const alertIcon = (type: string): LucideIcon => ALERT_ICON[type as AlertTypeCode] ?? BellIcon;

/** Alert type glyph in a round badge tinted by severity. */
/** "ADAS" (road camera) or "DMS" (driver camera) for dashcam alert types, from the type's category; null otherwise. */
export function dashcamKind(type: string): 'ADAS' | 'DMS' | null {
  const cat = ALERT_TYPE_MAP[type as AlertTypeCode]?.category ?? '';
  return cat.startsWith('ADAS') ? 'ADAS' : cat.startsWith('DMS') ? 'DMS' : null;
}

/** Small ADAS / DMS tag next to a dashcam alert's name. */
export function DashcamBadge({ type, className }: { type: string; className?: string }) {
  const { t } = useTranslation();
  const kind = dashcamKind(type);
  if (!kind) return null;
  return (
    <span
      className={cn('rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-muted-foreground', className)}
      title={kind === 'ADAS' ? t('ADAS (road camera)') : t('DMS (driver camera)')}
    >
      {kind}
    </span>
  );
}

export function AlertTypeIcon({ type, severity, size = 'md', className }: { type: string; severity: AlertSeverity; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const { t } = useTranslation();
  const Icon = alertIcon(type);
  const color = SEVERITY_COLOR[severity];
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center rounded-full', size === 'sm' ? 'size-6' : size === 'lg' ? 'size-9' : 'size-7', className)}
      style={{ backgroundColor: `${color}1f`, color }}
      title={t(SEVERITY_LABEL[severity])}
    >
      <Icon className={size === 'sm' ? 'size-3.5' : size === 'lg' ? 'size-5' : 'size-4'} aria-hidden />
    </span>
  );
}
