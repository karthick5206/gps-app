import { requireOptionalNativeModule } from 'expo';

/**
 * JS API of the native tracking engine: Android foreground service (android/…/trackerengine) and iOS background
 * location (ios/Engine.swift), with the same API. Tracking, the queue and uploads run natively, also when the JS app
 * is not running.
 */

export interface NativeTrackerConfig {
  intervalSec: number;
  stoppedIntervalSec: number;
  distanceM: number;
  maxAccuracyM: number;
  batchMax: number;
}

/** Why tracking stopped on its own (null after a user Stop). */
export type StopReason = 'REVOKED' | 'INVALID' | 'INACTIVE' | null;

export interface TrackerStatus {
  running: boolean;
  wanted: boolean;
  hasToken: boolean;
  serverUrl: string;
  /** "moving" = high-accuracy GPS; "stationary" = low-power heartbeat mode. */
  mode: 'moving' | 'stationary';
  lastFixAt: number | null;
  lastAcc: number | null;
  lastSpd: number | null;
  lastAcceptedAt: number | null;
  lastUploadAt: number | null;
  lastError: string | null;
  failures: number;
  backoffUntil: number | null;
  queueSize: number;
  mockCount: number;
  droppedCount: number;
  stopReason: StopReason;
  /** The administrator requires tracking: Stop is refused and any stop is undone. */
  required: boolean;
  /** Outside the company's privacy hours: no fixes are kept or sent (app 1.7+; older engines: undefined). */
  offDuty?: boolean;
  config: NativeTrackerConfig;
}

export type StartResult = 'started' | 'no_token' | 'no_permission' | (string & {});
export type SosResult = 'sent' | 'queued' | 'rejected' | 'no_location' | 'no_token' | 'stopped' | 'unavailable';

interface NativeModuleShape {
  start(token: string, serverUrl: string | null, config: Partial<NativeTrackerConfig> | null): Promise<StartResult>;
  stop(why?: string): Promise<boolean>;
  uploadNow(): Promise<number>;
  isRunning(): boolean;
  getStatus(): Promise<TrackerStatus>;
  setConfig(config: Partial<NativeTrackerConfig>): Promise<boolean>;
  setCredentials(token: string, serverUrl: string | null): Promise<boolean>;
  initServerUrl(buildUrl: string | null): Promise<string>;
  setServerUrl(url: string): Promise<string>;
  sendSos(): Promise<SosResult>;
  flush(): Promise<boolean>;
  resetStopReason(): Promise<boolean>;
  clear(): Promise<boolean>;
  openAutostartSettings(): Promise<'oem' | 'app_details' | 'none'>;
  hasOemAutostart(): boolean;
  manufacturer(): string;
  takeCrash(): string | null;
  deviceInfo(): DeviceInfo;
  wifiName?(): string | null;
  installId(): string;
  savedToken(): string;
  setLanguage(code: string): void;
}

export interface DeviceInfo {
  manufacturer: string;
  model: string;
  android: string;
  sdk: number;
}

/** Null on platforms without the native module (web). */
const Native = requireOptionalNativeModule<NativeModuleShape>('VeetraxTracker');

export const isAvailable = Native != null;

const unavailable = () => new Error('VeeTrax tracker engine is not available on this platform');

/** The native engine keeps the server address itself (initServerUrl / server moves), so none is passed here. */
export function start(token: string, config?: Partial<NativeTrackerConfig>): Promise<StartResult> {
  return Native ? Native.start(token, null, config ?? null) : Promise.reject(unavailable());
}

/**
 * The server address in use: the phone's stored one (the build an install started with, or where the server
 * moved it), else [buildUrl], which is then stored. Without the native module: [buildUrl].
 */
export function initServerUrl(buildUrl: string): Promise<string> {
  return Native ? Native.initServerUrl(buildUrl).catch(() => buildUrl) : Promise.resolve(buildUrl);
}

/** Stores a new server address (activation screen "Demo account"); resolves with the address now in use. */
export function setServerUrl(url: string): Promise<string> {
  return Native ? Native.setServerUrl(url) : Promise.resolve(url);
}

/** Delivers the queue now; resolves with how many points are still waiting. */
export function uploadNow(): Promise<number> {
  return Native ? Native.uploadNow() : Promise.resolve(0);
}

export function stop(why?: string): Promise<boolean> {
  return Native ? Native.stop(why) : Promise.resolve(false);
}

export function isRunning(): boolean {
  return Native ? Native.isRunning() : false;
}

export function getStatus(): Promise<TrackerStatus | null> {
  return Native ? Native.getStatus() : Promise.resolve(null);
}

export function setConfig(config: Partial<NativeTrackerConfig>): Promise<boolean> {
  return Native ? Native.setConfig(config) : Promise.resolve(false);
}

export function setCredentials(token: string): Promise<boolean> {
  return Native ? Native.setCredentials(token, null) : Promise.resolve(false);
}

export function sendSos(): Promise<SosResult> {
  return Native ? Native.sendSos() : Promise.resolve('unavailable');
}

export function flush(): Promise<boolean> {
  return Native ? Native.flush() : Promise.resolve(false);
}

export function resetStopReason(): Promise<boolean> {
  return Native ? Native.resetStopReason() : Promise.resolve(false);
}

export function clear(): Promise<boolean> {
  return Native ? Native.clear() : Promise.resolve(false);
}

export function openAutostartSettings(): Promise<'oem' | 'app_details' | 'none'> {
  return Native ? Native.openAutostartSettings() : Promise.resolve('none');
}

export function hasOemAutostart(): boolean {
  return Native ? Native.hasOemAutostart() : false;
}

export function manufacturer(): string {
  return Native ? Native.manufacturer() : '';
}

/** The last native crash (stack trace) saved by CrashLog, cleared once read. */
export function takeCrash(): string | null {
  try {
    return Native ? Native.takeCrash() : null;
  } catch {
    return null;
  }
}

/** Android ID for this app on this phone (stable across updates and reinstalls), or '' when unavailable. */
export function installId(): string {
  try {
    return Native ? Native.installId() : '';
  } catch {
    return '';
  }
}

/** The language for the notifications the native engine shows. */
export function setLanguage(code: string): void {
  try {
    Native?.setLanguage(code);
  } catch {
    // An older native build: its notifications stay in English.
  }
}

/** The token held by the native engine, or '' (used when the app's own copy was lost). */
export function savedToken(): string {
  try {
    return Native ? Native.savedToken() : '';
  } catch {
    return '';
  }
}

/** The Wi-Fi name the phone is on (Android; null on iPhone, older builds or without location permission). */
export function wifiName(): string | null {
  try {
    return Native?.wifiName ? Native.wifiName() : null;
  } catch {
    return null;
  }
}

export function deviceInfo(): DeviceInfo | null {
  try {
    return Native ? Native.deviceInfo() : null;
  } catch {
    return null;
  }
}
