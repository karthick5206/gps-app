import * as Location from 'expo-location';
import { Platform } from 'react-native';
import { api, ApiError, type VerifyResponse } from './api';
import { APP_VERSION, deviceName, requestNotifications } from './device';
import { clearPhotoNotes } from './photo-notes';
import { getToken, sessionFrom, setToken, store } from './state';
import { S } from './strings';
import { applyConfig, startNative, Tracker, type TrackerStatus } from './tracking';

export type BeginResult = { ok: true; backgroundDenied: boolean } | { ok: false; message: string };

const INACTIVE_RECHECK_MS = 60 * 60_000;

/**
 * Asks for the permissions (foreground, then background, then notifications) and starts the native service.
 * Call only after the in-app disclosure was accepted, or when the permissions are already granted.
 */
export async function beginTracking(): Promise<BeginResult> {
  let fg = await Location.getForegroundPermissionsAsync();
  if (!fg.granted) fg = await Location.requestForegroundPermissionsAsync();
  if (!fg.granted) return { ok: false, message: S.permDeniedForeground };

  let bg = await Location.getBackgroundPermissionsAsync();
  if (!bg.granted) bg = await Location.requestBackgroundPermissionsAsync().catch(() => bg);

  await requestNotifications();

  const err = await startNative().catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
  if (err) return { ok: false, message: err === 'no_permission' ? S.permDeniedForeground : err };
  return { ok: true, backgroundDenied: !bg.granted };
}

const SIGN_OUT_UPLOAD_MS = 20_000;

/** True when tracking can start without showing the disclosure (everything already granted). */
export async function permissionsReady(): Promise<boolean> {
  const [fg, bg] = await Promise.all([Location.getForegroundPermissionsAsync(), Location.getBackgroundPermissionsAsync()]);
  return fg.granted && bg.granted;
}

/** Saves a new activation (code verified, or restored after a reinstall) and hands the token to the native engine. */
export async function saveActivation(r: VerifyResponse): Promise<void> {
  // A new activation starts the native engine from scratch: an old token, queue or stop reason (e.g. left by an
  // earlier install) must not reject the new one or sign this activation out again.
  await Tracker.clear().catch(() => undefined);
  await setToken(r.token);
  // The native engine keeps its own copy so it can upload with the app closed.
  await Tracker.setCredentials(r.token).catch(() => undefined);
  store.setNotice(null);
  store.setSession(sessionFrom(r));
  // Config is stored for the next start; a failure here must not keep the user on this screen.
  await applyConfig(r.config).catch(() => undefined);
}

/**
 * No token in the app (new version installed, or the app reinstalled): picks the activation up again without a code.
 * 1. The native engine still holds the token (an update that lost the app's secure storage) → check it with /me.
 * 2. Otherwise the server knows this phone's install id from its last activation → a new token.
 * Returns true when the phone is signed in again.
 */
export async function restoreActivation(): Promise<boolean> {
  const saved = Tracker.savedToken();
  if (saved) {
    try {
      const me = await api.me(saved);
      await setToken(saved);
      store.setSession(sessionFrom(me));
      await applyConfig(me.config).catch(() => undefined);
      return true;
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 401) return false; // offline: try again on the next start
    }
  }
  const installId = Tracker.installId();
  if (!installId) return false;
  try {
    await saveActivation(await api.restore({ installId, deviceName: deviceName(), appVersion: APP_VERSION, platform: Platform.OS }));
    return true;
  } catch {
    return false;
  }
}

/** The user deactivated this phone: also ends the session on the server (else a reinstall would restore it). */
export async function deactivate(): Promise<void> {
  const token = await getToken();
  // Signing out deletes the queue, so anything unsent goes first (the screen has already warned if offline).
  await Promise.race([Tracker.uploadNow().catch(() => 0), new Promise((done) => setTimeout(done, SIGN_OUT_UPLOAD_MS))]);
  if (token) await api.signOut(token).catch(() => undefined);
  await signOut(S.reasonSignedOut);
}

/** Delete account: the server deletes first (errors reach the caller, nothing local changes), then this phone signs out. */
export async function deleteAccount(): Promise<void> {
  const token = await getToken();
  if (!token) return signOut(S.accountDeleted);
  await api.deleteAccount(token);
  await signOut(S.accountDeleted);
}

/** Stops tracking and clears the token and all local data. `notice` is shown on the activation screen. */
export async function signOut(notice: string | null): Promise<void> {
  await Tracker.clear().catch(() => undefined);
  // Unsent photo notes and their photo files are deleted too (privacy).
  await clearPhotoNotes().catch(() => undefined);
  await setToken(null);
  store.setInactive(false);
  store.setInactiveCheckAt(0);
  store.setNotice(notice);
  store.setSession(null);
}

/** Handles 401 / 403 INACTIVE from a JS call (/me). Returns true when the error was one of those. */
export async function handleAuthError(e: unknown): Promise<boolean> {
  if (!(e instanceof ApiError)) return false;
  if (e.status === 401) {
    await signOut(e.code === 'REVOKED' ? S.reasonRevoked : S.reasonInvalid);
    return true;
  }
  if (e.status === 403 && e.code === 'INACTIVE') {
    await Tracker.stop('server answered INACTIVE (app check)').catch(() => undefined);
    store.setInactive(true);
    store.setInactiveCheckAt(Date.now() + INACTIVE_RECHECK_MS);
    return true;
  }
  return false;
}

/**
 * Reacts to a stop decided by the native uploader: REVOKED / INVALID → sign out (the engine already deleted
 * the token and queue). INACTIVE is shown on the home screen and re-checked hourly.
 */
export async function syncStopReason(st: TrackerStatus | null): Promise<void> {
  if (!st) return;
  if (st.stopReason === 'REVOKED') await signOut(S.reasonRevoked);
  else if (st.stopReason === 'INVALID') await signOut(S.reasonInvalid);
}

/** Tracking is blocked by the administrator (from an upload or from /me). */
export function isInactive(st: TrackerStatus | null): boolean {
  return st?.stopReason === 'INACTIVE' || store.inactive();
}

/** While INACTIVE: at most hourly, ask /me; when it works again, clear the stop reason (the user starts again). */
export async function recheckInactive(st: TrackerStatus | null, force = false): Promise<void> {
  const token = await getToken();
  if (!token || !isInactive(st)) return;
  if (!force && Date.now() < store.inactiveCheckAt()) return;
  store.setInactiveCheckAt(Date.now() + INACTIVE_RECHECK_MS);
  try {
    const me = await api.me(token);
    await Tracker.resetStopReason();
    store.setInactive(false);
    store.setSession(sessionFrom(me));
    await applyConfig(me.config);
  } catch (e) {
    await handleAuthError(e);
  }
}

const SESSION_REFRESH_MS = 30_000;
let lastSessionRefresh = 0;

/**
 * Reads /me again (names, licence, the account's photo switches) when the home screen comes back into view or the app
 * returns to the foreground; at most every 30 s unless forced. Offline: keeps what we have.
 */
export async function refreshSession(force = false): Promise<void> {
  if (!force && Date.now() - lastSessionRefresh < SESSION_REFRESH_MS) return;
  const token = await getToken();
  if (!token || !store.session() || store.inactive()) return;
  lastSessionRefresh = Date.now();
  try {
    const me = await api.me(token);
    store.setSession(sessionFrom(me));
  } catch (e) {
    await handleAuthError(e);
  }
}
