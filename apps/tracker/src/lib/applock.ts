import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

/**
 * Optional app lock (Me → Lock app with fingerprint). The Tracker stays signed in for tracking, so this is a lock in
 * front of the screens, not a sign-in: tracking and SOS keep working while it is locked. Nothing biometric leaves the
 * phone. English only for now (Hindi / Tamil need a fluent review).
 */
export type LockKind = 'FACE' | 'FINGERPRINT' | 'OTHER';
type State = { enabled: boolean; locked: boolean; kind: LockKind | null };

const KEY = 'vt.trackerLock';
/** Back from the background after this long: locked again. */
const LOCK_AFTER_MS = 60_000;

let state: State = { enabled: false, locked: false, kind: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
let backgroundAt: number | null = null;

async function detect(): Promise<LockKind | null> {
  try {
    if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync())) return null;
    const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
    if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) return 'FACE';
    if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) return 'FINGERPRINT';
    return 'OTHER';
  } catch {
    return null;
  }
}

async function check(prompt: string): Promise<boolean> {
  try {
    return (await LocalAuthentication.authenticateAsync({ promptMessage: prompt, cancelLabel: 'Cancel', disableDeviceFallback: false })).success;
  } catch {
    return false;
  }
}

export const appLock = {
  /** App start: with the lock on (and a finger / face still set up on the phone) the app opens locked. */
  async restore() {
    const [on, kind] = await Promise.all([SecureStore.getItemAsync(KEY).catch(() => null), detect()]);
    const enabled = on === '1' && kind !== null;
    set({ enabled, kind, locked: enabled });
  },
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
  async unlock() {
    if (await check('Unlock VeeTrax Tracker')) set({ locked: false });
  },
  /** Turns the lock on (after one successful scan) or off. Returns false when the phone has none or it failed. */
  async setEnabled(on: boolean): Promise<boolean> {
    if (on) {
      const kind = await detect();
      if (!kind || !(await check('Confirm it is you'))) return false;
      await SecureStore.setItemAsync(KEY, '1').catch(() => undefined);
      set({ enabled: true, kind, locked: false });
      return true;
    }
    await SecureStore.deleteItemAsync(KEY).catch(() => undefined);
    set({ enabled: false, locked: false });
    return true;
  },
  /** Sign-out / deactivate: the lock goes with the session. */
  async reset() {
    await SecureStore.deleteItemAsync(KEY).catch(() => undefined);
    set({ enabled: false, locked: false });
  },
  async available(): Promise<LockKind | null> {
    const kind = await detect();
    set({ kind });
    return kind;
  },
};

AppState.addEventListener('change', (s) => {
  if (s === 'background') backgroundAt = Date.now();
  else if (s === 'active' && backgroundAt !== null) {
    const away = Date.now() - backgroundAt;
    backgroundAt = null;
    if (state.enabled && away >= LOCK_AFTER_MS) set({ locked: true });
  }
});

export function useAppLock(): State {
  return useSyncExternalStore(appLock.subscribe, appLock.get);
}

export function lockName(kind: LockKind | null): string {
  if (kind === 'FACE') return Platform.OS === 'ios' ? 'Face ID' : 'face unlock';
  if (kind === 'FINGERPRINT') return Platform.OS === 'ios' ? 'Touch ID' : 'fingerprint';
  return 'fingerprint';
}
