import { router, Stack, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { api, syncServerUrl } from '@/lib/api';
import { installJsCrashHandler, reportCrashes } from '@/lib/crash';
import { handleAuthError, restoreActivation, syncStopReason } from '@/lib/control';
import { initLanguage } from '@/lib/language';
import { getToken, hasToken, sessionFrom, store, useStoreVersion } from '@/lib/state';
import { S } from '@/lib/strings';
import { JS } from '@/lib/jobs';
import { useColors } from '@/lib/theme';
import { applyConfig, resumeIfWanted, Tracker } from '@/lib/tracking';
import { AppLockScreen } from '@/components/AppLock';
import { appLock } from '@/lib/applock';
import { listenPushTaps, registerPush } from '@/lib/push';

installJsCrashHandler();
SplashScreen.preventAutoHideAsync().catch(() => undefined);

/**
 * Runs once per app start: handles a stop the native engine decided while the app was closed (REVOKED /
 * INVALID → sign out), resumes tracking if it is wanted but not running, and refreshes names / config.
 */
async function startup(): Promise<void> {
  // First: every request goes to the address the native engine keeps (it may have moved to a new server).
  await syncServerUrl();
  // Works signed in or not: a crash during activation is the one we most need to see.
  reportCrashes().catch(() => undefined);
  const token = await getToken();
  if (!token || !store.session()) return;
  const st = await Tracker.getStatus().catch(() => null);
  await syncStopReason(st);
  if (!(await getToken())) return;
  // Make sure the native engine has the token (e.g. an install that activated before the native engine existed).
  if (st && !st.hasToken && !st.stopReason) await Tracker.setCredentials(token).catch(() => undefined);
  await resumeIfWanted();
  try {
    const me = await api.me(token);
    store.setSession(sessionFrom(me));
    if (store.inactive() || st?.stopReason === 'INACTIVE') {
      // /me works again, so the administrator switched the device back on; the user taps Start.
      store.setInactive(false);
      await Tracker.resetStopReason().catch(() => undefined);
    }
    await applyConfig(me.config);
    Tracker.flush().catch(() => undefined);
  } catch (e) {
    await handleAuthError(e);
  }
}

initLanguage();

export default function RootLayout() {
  const [ready, setReady] = useState(false);
  useStoreVersion();
  const c = useColors();
  const segments = useSegments();
  // The session row is written together with the token on activation and cleared on sign-out.
  const signedIn = ready && hasToken() && !!store.session();

  // Move between Activate and Home only after this layout has re-rendered with the new sign-in state. Navigating
  // from the Activate screen right after saving the token raced the guard (still signed out) and left the user on
  // Activate until the app was reopened.
  useEffect(() => {
    if (!ready) return;
    const onActivate = segments[0] === 'activate';
    if (signedIn && onActivate) router.replace('/');
    else if (!signedIn && !onActivate) router.replace('/activate');
  }, [ready, signedIn, segments]);

  useEffect(() => {
    getToken()
      .catch(() => null)
      // After an update or reinstall the app may have lost its token: take the activation up again (max 8 s).
      .then((token) => (token ? undefined : Promise.race([restoreActivation(), new Promise((r) => setTimeout(r, 8000))])))
      .catch(() => undefined)
      // App lock on: opens locked (before the first screen draws, so nothing shows behind it).
      .then(() => appLock.restore())
      .catch(() => undefined)
      .finally(() => {
        setReady(true);
        SplashScreen.hideAsync().catch(() => undefined);
        startup().catch(() => undefined);
      });
  }, []);

  // Push: register after sign-in (asks permission once) and open what a tapped notification is about.
  useEffect(() => {
    if (!ready || !signedIn) return;
    void registerPush();
    return listenPushTaps();
  }, [ready, signedIn]);

  // Signed out / deactivated: the lock goes with the session.
  useEffect(() => {
    if (ready && !signedIn) void appLock.reset();
  }, [ready, signedIn]);

  if (!ready) return null;

  return (
    <SafeAreaProvider>
      {/* Every screen starts with the dark brand band (or the camera), so light status-bar icons everywhere. */}
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerTintColor: c.headerText,
          headerStyle: { backgroundColor: c.header },
          headerTitleStyle: { fontWeight: '700', fontSize: 18 },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: c.background },
        }}
      >
        <Stack.Protected guard={signedIn}>
          {/* Bottom tabs (Home · Attendance · Notes · Me) with the SOS bar; each tab draws its own header. */}
          <Stack.Screen name="(tabs)" options={{ title: S.appName, headerShown: false }} />
          <Stack.Screen name="disclosure" options={{ title: S.disclosureTitle, presentation: 'modal' }} />
          <Stack.Screen name="details" options={{ title: S.phoneCheck }} />
          <Stack.Screen name="profile" options={{ title: S.profileTitle }} />
          <Stack.Screen name="checkin-camera" options={{ headerShown: false, presentation: 'fullScreenModal' }} />
          <Stack.Screen name="checkin-qr" options={{ headerShown: false, presentation: 'fullScreenModal' }} />
          <Stack.Screen name="face-check" options={{ headerShown: false, presentation: 'fullScreenModal' }} />
          <Stack.Screen name="features" options={{ title: S.featuresTitle }} />
          <Stack.Screen name="request" options={{ title: S.requestLeaveTitle }} />
          <Stack.Screen name="requests" options={{ title: S.allRequests }} />
          <Stack.Screen name="job" options={{ title: JS.title }} />
          <Stack.Screen name="job-new" options={{ title: JS.newJobTitle }} />
          <Stack.Screen name="job-history" options={{ title: JS.historyTitle }} />
          <Stack.Screen name="expenses" options={{ title: JS.expenses }} />
          <Stack.Screen name="notices" options={{ title: S.noticesTitle }} />
          <Stack.Screen name="notice" options={{ title: S.noticesTitle }} />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="activate" options={{ headerShown: false }} />
        </Stack.Protected>
      </Stack>
      {signedIn ? <AppLockScreen /> : null}
    </SafeAreaProvider>
  );
}
