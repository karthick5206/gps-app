import * as LocalAuthentication from 'expo-local-authentication';

/**
 * Identity check before Check In / Check Out (company setting identityCheck = FINGERPRINT or BOTH): the phone's own
 * fingerprint / face unlock, or its PIN / pattern when no biometric is set up. Nothing biometric leaves the phone.
 * English only for now (Hindi / Tamil need a fluent review).
 */
export async function confirmIdentity(kind: 'IN' | 'OUT'): Promise<{ ok: true } | { ok: false; message: string | null }> {
  try {
    const level = await LocalAuthentication.getEnrolledLevelAsync();
    if (level === LocalAuthentication.SecurityLevel.NONE) {
      return { ok: false, message: 'Your company asks for your fingerprint at Check In. Set a fingerprint or screen lock on this phone first (Settings → Security).' };
    }
    const r = await LocalAuthentication.authenticateAsync({
      promptMessage: kind === 'IN' ? 'Confirm it is you to check in' : 'Confirm it is you to check out',
      cancelLabel: 'Cancel',
      disableDeviceFallback: false,
    });
    if (r.success) return { ok: true };
    // Cancelled by the user: no message needed.
    return { ok: false, message: r.error === 'user_cancel' || r.error === 'system_cancel' || r.error === 'app_cancel' ? null : 'Could not confirm it is you. Try again.' };
  } catch {
    return { ok: false, message: 'Could not confirm it is you. Try again.' };
  }
}
