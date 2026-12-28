import { useQuery, useQueryClient } from '@tanstack/react-query';
import { can as canDo, type Action, type LoginResponse, type Me, type MenuKey } from '@veetracer/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Alert, AppState } from 'react-native';
import { api, refreshAccessTokenOutcome, setSessionExpiredHandler } from '@/lib/api';
import type { OfflineIdentity } from '@/features/transport/sos-context';
import { forgetOfflineIdentity, loadOfflineIdentity } from '@/features/transport/sos-store';
import { serverChoice, serverUrl } from '@/lib/config';
import { session } from '@/lib/session';
import { liveStore } from '@/features/live/live-store';
import { clearPhotoCache } from '@/features/objects/object-photo';
import { unregisterPush } from '@/features/notifications/push';
import { biometric, biometricName } from '@/features/auth/biometric';
import { applyThemePreference, restoreThemePreference } from '@/features/theme/theme';
import { i18n, restoreLanguage, setLanguage } from '@/lib/i18n';
import { display } from '@/features/display/display';
import { voiceAlerts } from '@/features/notifications/voice';
import { basemap } from '@/features/map/basemap';
import { clearPhotoNoteQueue } from '@/features/photo-notes/photo-note-store';

/**
 * `offline` (r114, QA B4): the app started with a saved session but could not reach the server, and the last signed-in
 * user had an ETMS SOS section (passenger / driver). The session is kept (not signed out) and only the offline SOS
 * screen is shown until the server answers again. Every other user keeps the old behaviour (sign-in screen).
 */
export type AuthStatus = 'loading' | 'authenticated' | 'anonymous' | 'offline';

export interface AuthContextValue {
  status: AuthStatus;
  /** Set while `status === 'offline'`: whose SOS queues to load. */
  offlineIdentity: OfflineIdentity | null;
  /** Offline: try the server again now. */
  retryOnline: () => void;
  me: Me | undefined;
  companyId: string | null;
  signIn: (res: LoginResponse) => void;
  /** 'forget' also ends a kept fingerprint session; plain sign-out keeps it when Face ID / fingerprint is on. */
  signOut: (how?: 'forget' | unknown) => void;
  signInQuick: () => Promise<'ok' | 'expired' | 'offline'>;
  switchCompany: (companyId: string | null) => void;
  can: (menu: MenuKey, action?: Action) => boolean;
}

export const meQueryKey = (companyId: string | null) => ['me', companyId] as const;

const AuthContext = createContext<AuthContextValue | null>(null);

/** Right after a password / code sign-in: "Sign in faster next time?" once (then not again for 30 days). */
async function offerBiometric() {
  // "Sign in with fingerprint" was tapped on the sign-in screen: ask for the finger now, no question first.
  if (biometric.takeWantAfterSignIn()) {
    if (await biometric.detect()) setTimeout(() => void biometric.setEnabled(true, i18n.t('Confirm it is you'), i18n.t('Cancel')), 800);
    return;
  }
  if (!(await biometric.shouldOffer())) return;
  const name = biometricName(biometric.get().kind);
  setTimeout(() => {
    Alert.alert(i18n.t('Sign in faster next time'), i18n.t('Use {{method}} instead of typing your password.', { method: name }), [
      { text: i18n.t('Not now'), style: 'cancel', onPress: () => void biometric.snoozeOffer() },
      { text: i18n.t('Turn on'), onPress: () => void biometric.setEnabled(true, i18n.t('Confirm it is you'), i18n.t('Cancel')).then((ok) => !ok && void biometric.snoozeOffer()) },
    ]);
  }, 1200);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [offlineIdentity, setOfflineIdentity] = useState<OfflineIdentity | null>(null);
  const companyId = useSyncExternalStore(session.subscribe, session.getCompanyId);

  // Restore the session from the refresh token in the keystore.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await Promise.all([session.load(), serverChoice.restore(), restoreThemePreference(), restoreLanguage(), display.restore(), basemap.restore(), voiceAlerts.restore()]);
      await biometric.restore(!!session.getRefreshToken());
      const outcome = session.getRefreshToken() ? await refreshAccessTokenOutcome() : 'rejected';
      const identity = outcome === 'offline' ? await loadOfflineIdentity() : null;
      if (cancelled) return;
      if (outcome === 'ok') return setStatus('authenticated');
      if (identity) {
        // No connection, and this phone's user has an SOS section: keep the session, open the offline SOS screen.
        setOfflineIdentity(identity);
        return setStatus('offline');
      }
      session.clear();
      setStatus('anonymous');
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Offline: retry the server every 15 s and when the app comes to the foreground.
  const retryOnline = useCallback(() => {
    void refreshAccessTokenOutcome().then((outcome) => {
      if (outcome === 'offline') return;
      setOfflineIdentity(null);
      if (outcome === 'ok') return setStatus('authenticated');
      forgetOfflineIdentity();
      session.clear();
      setStatus('anonymous');
    });
  }, []);
  useEffect(() => {
    if (status !== 'offline') return;
    const id = setInterval(retryOnline, 15_000);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') retryOnline();
    });
    return () => {
      clearInterval(id);
      sub.remove();
    };
  }, [status, retryOnline]);

  /**
   * Sign out. With Face ID / fingerprint on, a normal sign-out keeps the session in the keystore so the sign-in
   * screen can offer "Sign in with fingerprint"; 'forget' (Use password instead, account deleted, session expired)
   * ends it on the server like before.
   */
  const signOut = useCallback((how?: unknown) => {
    const refreshToken = session.getRefreshToken();
    const keep = how !== 'forget' && biometric.get().enabled && !!refreshToken;
    forgetOfflineIdentity();
    setOfflineIdentity(null);
    void unregisterPush();
    if (keep && refreshToken) {
      const me = queryClient.getQueryData<Me>(meQueryKey(session.getCompanyId())) ?? queryClient.getQueryData<Me>(meQueryKey(null));
      void biometric.keepQuick({ token: refreshToken, name: me?.user.name || me?.user.email || '', server: serverUrl() });
    } else {
      void biometric.reset();
      void biometric.dropQuick().then((old) => old && old !== refreshToken && api.post('/auth/logout', { refreshToken: old }, { anonymous: true }).catch(() => undefined));
      if (refreshToken) api.post('/auth/logout', { refreshToken }, { anonymous: true }).catch(() => undefined);
    }
    session.clear();
    liveStore.reset();
    clearPhotoCache();
    // Unsent photo notes and their photos leave the phone with the session (privacy).
    clearPhotoNoteQueue();
    queryClient.clear();
    setStatus('anonymous');
  }, [queryClient]);

  useEffect(() => {
    setSessionExpiredHandler(() => {
      if (status !== 'authenticated') return;
      Alert.alert(i18n.t('Signed out'), i18n.t('Your session has expired. Please sign in again.'));
      signOut('forget');
    });
  }, [signOut, status]);

  const meQuery = useQuery({
    queryKey: meQueryKey(companyId),
    queryFn: ({ signal }) => api.get<Me>('/auth/me', undefined, signal),
    enabled: status === 'authenticated',
    staleTime: 5 * 60_000,
  });

  // Back in the foreground: read /auth/me again (company switches such as the photo features may have changed).
  useEffect(() => {
    if (status !== 'authenticated') return;
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void queryClient.invalidateQueries({ queryKey: ['me'] });
    });
    return () => sub.remove();
  }, [status, queryClient]);

  // A stale company selection falls back to the platform company; other failures sign out.
  useEffect(() => {
    if (!meQuery.isError) return;
    if (companyId) session.setCompanyId(null);
    else signOut('forget');
  }, [meQuery.isError, companyId, signOut]);

  const signIn = useCallback(
    (res: LoginResponse) => {
      session.setCompanyId(null);
      session.setTokens(res);
      queryClient.setQueryData(meQueryKey(null), res.me);
      setStatus('authenticated');
      // A typed sign-in replaces any kept fingerprint session (ended on the server).
      void biometric.dropQuick().then((old) => old && api.post('/auth/logout', { refreshToken: old }, { anonymous: true }).catch(() => undefined));
      void offerBiometric();
    },
    [queryClient],
  );

  /** "Sign in with fingerprint" on the sign-in screen: the finger was checked; reopen the kept session. */
  const signInQuick = useCallback(async (): Promise<'ok' | 'expired' | 'offline'> => {
    const q = await biometric.quick(serverUrl());
    if (!q) return 'expired';
    session.setCompanyId(null);
    session.setTokens({ accessToken: '', refreshToken: q.token, expiresIn: 0 });
    const outcome = await refreshAccessTokenOutcome();
    if (outcome === 'ok') {
      await biometric.dropQuick();
      setStatus('authenticated');
      return 'ok';
    }
    session.clear();
    if (outcome === 'rejected') await biometric.dropQuick();
    return outcome === 'offline' ? 'offline' : 'expired';
  }, []);

  const switchCompany = useCallback(
    (id: string | null) => {
      if (id === session.getCompanyId()) return;
      session.setCompanyId(id);
      liveStore.reset();
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
    },
    [queryClient],
  );

  const me = meQuery.data;
  // The profile theme (also set from the web app) wins once it is known.
  const themePref = me?.user.preferences.theme;
  useEffect(() => {
    if (themePref) applyThemePreference(themePref);
  }, [themePref]);
  const languagePref = me?.user.preferences.language;
  useEffect(() => {
    if (languagePref) setLanguage(languagePref);
  }, [languagePref]);
  const textSizePref = me?.user.preferences.textSize;
  const iconSizePref = me?.user.preferences.mapIconSize;
  useEffect(() => {
    display.set({ textSize: textSizePref, mapIconSize: iconSizePref });
  }, [textSizePref, iconSizePref]);
  // Person photos switched on / off: reload the live snapshot (it carries the photo versions).
  const personPhotos = me?.company.photoFeatures?.personPhotos;
  const lastPersonPhotos = useRef(personPhotos);
  useEffect(() => {
    if (lastPersonPhotos.current === personPhotos) return;
    const first = lastPersonPhotos.current === undefined;
    lastPersonPhotos.current = personPhotos;
    if (!first && liveStore.snapshotLoaded) liveStore.loadSnapshot().catch(() => undefined);
  }, [personPhotos]);
  const can = useCallback((menu: MenuKey, action: Action = 'view') => !!me && canDo(me.permissions, menu, action), [me]);

  const value = useMemo<AuthContextValue>(
    () => ({ status, offlineIdentity, retryOnline, me, companyId, signIn, signInQuick, signOut, switchCompany, can }),
    [status, offlineIdentity, retryOnline, me, companyId, signIn, signInQuick, signOut, switchCompany, can],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
