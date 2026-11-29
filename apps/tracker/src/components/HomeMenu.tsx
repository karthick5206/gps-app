import { Alert, Linking } from 'react-native';
import { deactivate as deactivatePhone } from '@/lib/control';
import { S } from '@/lib/strings';
import type { TrackerStatus } from '@/lib/tracking';

/** Shared account actions (the old header menu is now the Me tab). */
export const WEB_URL = 'https://app.veetrax.com';
const PLAY_STORE_VEETRAX = 'https://play.google.com/store/apps/details?id=com.sasvata.veetrax';

/** Opens the VeeTrax app (its veetrax:// scheme), else its Play Store page. */
export function openVeetrax() {
  Linking.openURL('veetrax://').catch(() => Linking.openURL(PLAY_STORE_VEETRAX).catch(() => undefined));
}

/**
 * Sign out = deactivate this phone (tracking stops, a new code is needed). A phone whose company requires tracking
 * can't be signed out here; unsent points are mentioned so they aren't lost by surprise.
 */
export function confirmDeactivate(status: TrackerStatus | null, title: string = S.signOutConfirmTitle) {
  const queued = status?.queueSize ?? 0;
  if (status?.required) return Alert.alert(S.requiredTitle, S.requiredBody);
  Alert.alert(title, queued > 0 ? `${S.signOutConfirmBody}\n\n${S.signOutUnsent(queued)}` : S.signOutConfirmBody, [
    { text: S.cancel, style: 'cancel' },
    { text: S.ok, style: 'destructive', onPress: () => void deactivatePhone() },
  ]);
}
