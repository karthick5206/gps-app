import { useTranslation } from 'react-i18next';
import { Alert, View } from 'react-native';
import { SwitchRow } from '@/components/form';
import { Card, Chips, SectionTitle, Text } from '@/components/ui';
import { biometric, biometricName, LOCK_AFTER_CHOICES, useBiometric } from '@/features/auth/biometric';
import { SPACE } from '@/lib/theme';

/** More → Security: sign in with Face ID / fingerprint and when to ask again. Hidden on phones without it set up. */
export function SecurityCard() {
  const { t } = useTranslation();
  const b = useBiometric();
  if (!b.kind && !b.enabled) return null;
  const name = biometricName(b.kind);
  const toggle = async (on: boolean) => {
    const ok = await biometric.setEnabled(on, t('Confirm it is you'), t('Cancel'));
    if (!ok && on) Alert.alert(t('Not turned on'), t('{{method}} did not confirm. Try again, or check it is set up in the phone settings.', { method: name }));
  };
  const after = (m: number) => (m === 0 ? t('Every time') : m < 60 ? t('After {{n}} min', { n: m }) : t('After 1 hour'));
  return (
    <>
    <SectionTitle>{t('Security')}</SectionTitle>
    <Card style={{ gap: SPACE.sm, paddingVertical: SPACE.xs }}>
      <SwitchRow label={t('Sign in with {{method}}', { method: name })} hint={t('The app opens only after {{method}}. Your password is never stored on the phone.', { method: name })} value={b.enabled} onChange={(v) => void toggle(v)} />
      {b.enabled && (
        <View style={{ gap: SPACE.xs, paddingBottom: SPACE.sm }}>
          <Text size="sm" tone="muted">
            {t('Ask again when the app comes back')}
          </Text>
          <Chips options={LOCK_AFTER_CHOICES.map((m) => ({ value: String(m), label: after(m) }))} value={String(b.lockAfterMin)} onChange={(v) => void biometric.setLockAfter(Number(v))} />
        </View>
      )}
    </Card>
    </>
  );
}
