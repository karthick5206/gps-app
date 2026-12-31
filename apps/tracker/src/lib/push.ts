import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { Platform } from 'react-native';
import { request } from '@/lib/api';
import { getToken } from '@/lib/state';

/**
 * Push notifications (server v1.48+): new job / job cancelled, a new notice, a request answered. The phone sends its
 * Expo push token to POST tracker/v1/push-token after sign-in. Needs Firebase on Android (google-services.json in
 * the build) and the FCM key in the Tracker's Expo project; without them registration fails quietly and everything
 * still arrives the old way, on the next upload.
 */

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

let sentToken: string | null = null;

function projectId(): string | undefined {
  return (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId ?? Constants.easConfig?.projectId;
}

/** Asks for permission once (Android 13+ / iPhone), gets the token and tells the server. Safe to call often. */
export async function registerPush(): Promise<void> {
  try {
    const token = await getToken();
    if (!token) return;
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('staff', { name: 'Jobs and notices', importance: Notifications.AndroidImportance.HIGH, vibrationPattern: [0, 250, 250, 250] });
    }
    let perm = await Notifications.getPermissionsAsync();
    if (!perm.granted && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) return;
    const push = (await Notifications.getExpoPushTokenAsync({ projectId: projectId() })).data;
    if (!push || push === sentToken) return;
    await request('POST', '/push-token', { token: push }, token);
    sentToken = push;
  } catch {
    // No Firebase in this build, no network, or push not set up on the server: the app works the same without it.
  }
}

/** Opens what a tapped notification is about. */
function open(data: Record<string, unknown> | undefined): void {
  if (!data?.tracker) return;
  if (data.screen === 'job' && typeof data.id === 'string') router.push({ pathname: '/job', params: { id: data.id } });
  else if (data.screen === 'notice' && typeof data.id === 'string') router.push({ pathname: '/notice', params: { id: data.id } });
  else if (data.screen === 'requests') router.push('/requests');
}

/** Listens for taps (also the one that opened the app). Returns the clean-up. */
export function listenPushTaps(): () => void {
  Notifications.getLastNotificationResponseAsync()
    .then((r) => r && open(r.notification.request.content.data as Record<string, unknown>))
    .catch(() => undefined);
  const sub = Notifications.addNotificationResponseReceivedListener((r) => open(r.notification.request.content.data as Record<string, unknown>));
  return () => sub.remove();
}
