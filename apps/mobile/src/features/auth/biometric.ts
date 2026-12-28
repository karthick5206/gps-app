import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

/**
 * Sign in with Face ID / Touch ID / fingerprint: an app lock in front of the kept session (banking-app style).
 * The password is never stored: the session's refresh token stays in SecureStore as before, and the lock only decides
 * whether the app shows itself. Cold start with the lock on → locked; back from the background after `lockAfterMin`
 * → locked. "Use password instead" signs out.
 */
type State = { enabled: boolean; lockAfterMin: number; locked: boolean; kind: BiometricKind | null };
export type BiometricKind = 'FACE' | 'FINGERPRINT' | 'IRIS';

const KEYS = { enabled: 'vt.bio', after: 'vt.bioAfter', offerAt: 'vt.bioOfferAt', quick: 'vt.bioQuick' } as const;
/** A session kept at sign-out so the sign-in screen can offer "Sign in with fingerprint" (banking-app style). */
export type QuickSignIn = { token: string; name: string; server: string };
export const LOCK_AFTER_CHOICES = [0, 5, 60] as const;
const OFFER_SNOOZE_MS = 30 * 86_400_000;

let state: State = { enabled: false, lockAfterMin: 5, locked: false, kind: null };
/** Tapped "Sign in with fingerprint" before the first password sign-in: turn it on right after, without asking twice. */
let turnOnAfterSignIn = false;
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
let backgroundAt: number | null = null;

async function detectKind(): Promise<BiometricKind | null> {
  try {
    if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync())) return null;
    const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
    if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) return 'FACE';
    if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) return 'FINGERPRINT';
    if (types.includes(LocalAuthentication.AuthenticationType.IRIS)) return 'IRIS';
    return null;
  } catch {
    return null;
  }
}

export const biometric = {
  /** Reads the setting; with a kept session and the lock on, the app opens locked. */
  async restore(hasSession: boolean) {
    const [on, after, kind] = await Promise.all([SecureStore.getItemAsync(KEYS.enabled).catch(() => null), SecureStore.getItemAsync(KEYS.after).catch(() => null), detectKind()]);
    // Face / finger removed from the phone: the lock can't be opened, so it is off (the session is still protected by the phone lock).
    const enabled = on === '1' && kind !== null;
    set({ enabled, lockAfterMin: after !== null && Number.isFinite(Number(after)) ? Number(after) : 5, kind, locked: enabled && hasSession });
  },

  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },

  /** Shows the phone's Face ID / fingerprint prompt; true when it passed. */
  async check(prompt: string, cancel: string): Promise<boolean> {
    try {
      const r = await LocalAuthentication.authenticateAsync({ promptMessage: prompt, cancelLabel: cancel, disableDeviceFallback: false });
      return r.success;
    } catch {
      return false;
    }
  },

  async unlock(prompt: string, cancel: string): Promise<boolean> {
    const ok = await biometric.check(prompt, cancel);
    if (ok) set({ locked: false });
    return ok;
  },

  /** Turns the lock on (after a successful scan) or off. */
  async setEnabled(on: boolean, prompt: string, cancel: string): Promise<boolean> {
    if (on) {
      const kind = await detectKind();
      if (!kind) return false;
      if (!(await biometric.check(prompt, cancel))) return false;
      await SecureStore.setItemAsync(KEYS.enabled, '1').catch(() => undefined);
      set({ enabled: true, kind, locked: false });
      return true;
    }
    await SecureStore.deleteItemAsync(KEYS.enabled).catch(() => undefined);
    set({ enabled: false, locked: false });
    return true;
  },

  async setLockAfter(min: number) {
    await SecureStore.setItemAsync(KEYS.after, String(min)).catch(() => undefined);
    set({ lockAfterMin: min });
  },

  /** Sign-out: the lock is switched off with the session (the next person types their password). */
  async reset() {
    await SecureStore.deleteItemAsync(KEYS.enabled).catch(() => undefined);
    set({ enabled: false, locked: false });
  },

  /** The kept session for this server (null when none). */
  async quick(server: string): Promise<QuickSignIn | null> {
    try {
      const raw = await SecureStore.getItemAsync(KEYS.quick);
      const q = raw ? (JSON.parse(raw) as QuickSignIn) : null;
      return q && q.server === server && q.token ? q : null;
    } catch {
      return null;
    }
  },
  async keepQuick(q: QuickSignIn) {
    await SecureStore.setItemAsync(KEYS.quick, JSON.stringify(q)).catch(() => undefined);
  },
  /** Drops the kept session; returns its token so the caller can end it on the server. */
  async dropQuick(): Promise<string | null> {
    const raw = await SecureStore.getItemAsync(KEYS.quick).catch(() => null);
    await SecureStore.deleteItemAsync(KEYS.quick).catch(() => undefined);
    try {
      return raw ? ((JSON.parse(raw) as QuickSignIn).token ?? null) : null;
    } catch {
      return null;
    }
  },
  /** Phone has Face ID / fingerprint set up (for the sign-in screen, before anyone signs in). */
  async detect(): Promise<BiometricKind | null> {
    const kind = await detectKind();
    set({ kind });
    return kind;
  },
  wantAfterSignIn(on: boolean) {
    turnOnAfterSignIn = on;
  },
  takeWantAfterSignIn(): boolean {
    const v = turnOnAfterSignIn;
    turnOnAfterSignIn = false;
    return v;
  },

  /** After a password / code sign-in: offer the lock once, then not again for 30 days. */
  async shouldOffer(): Promise<boolean> {
    if (state.enabled) return false;
    const kind = await detectKind();
    if (!kind) return false;
    set({ kind });
    const at = await SecureStore.getItemAsync(KEYS.offerAt).catch(() => null);
    return !at || Date.now() - Number(at) > OFFER_SNOOZE_MS;
  },
  async snoozeOffer() {
    await SecureStore.setItemAsync(KEYS.offerAt, String(Date.now())).catch(() => undefined);
  },
};

// Back from the background after the chosen time: lock again.
AppState.addEventListener('change', (s) => {
  if (s === 'background') backgroundAt = Date.now();
  else if (s === 'active' && backgroundAt !== null) {
    const away = Date.now() - backgroundAt;
    backgroundAt = null;
    if (state.enabled && away >= state.lockAfterMin * 60_000) set({ locked: true });
  }
});

export function useBiometric(): State {
  return useSyncExternalStore(biometric.subscribe, biometric.get);
}

/** "Face ID", "Touch ID", "Fingerprint", "Face unlock" — what the phone calls it. */
export function biometricName(kind: BiometricKind | null): string {
  if (kind === 'FACE') return Platform.OS === 'ios' ? 'Face ID' : 'Face unlock';
  if (kind === 'FINGERPRINT') return Platform.OS === 'ios' ? 'Touch ID' : 'Fingerprint';
  if (kind === 'IRIS') return 'Iris';
  return 'Fingerprint';
}
