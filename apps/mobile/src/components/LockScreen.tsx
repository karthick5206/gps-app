import { FingerprintIcon, ScanFaceIcon } from 'lucide-react-native';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BrandMark } from '@/components/BrandMark';
import { Button, Text } from '@/components/ui';
import { useAuth } from '@/features/auth/auth';
import { biometric, biometricName, useBiometric } from '@/features/auth/biometric';
import { SPACE, useColors, useTheme } from '@/lib/theme';

/** Covers the whole app while it is locked: one big Face ID / fingerprint button, or "Use password instead". */
export function LockScreen() {
  const { t } = useTranslation();
  const c = useColors();
  const theme = useTheme();
  const { me, signOut } = useAuth();
  const { kind } = useBiometric();
  const name = biometricName(kind);
  const asked = useRef(false);

  const unlock = () => void biometric.unlock(t('Unlock VeeTrax'), t('Cancel'));
  // The prompt opens by itself once; the button is there if it was cancelled.
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    const id = setTimeout(unlock, 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const first = me?.user.name?.split(' ')[0];
  return (
    <SafeAreaView style={[StyleSheet.absoluteFill, { backgroundColor: c.brand, zIndex: 1000 }]}>
      <View style={styles.hero}>
        <BrandMark size={64} onLight={theme === 'sky' || theme === 'light'} />
        <Text style={{ color: c.brandForeground, fontSize: 28, fontWeight: '800', letterSpacing: -0.8 }}>VeeTrax</Text>
      </View>
      <View style={[styles.sheet, { backgroundColor: c.background }]}>
        <Text size="xl" weight="700">
          {first ? t('Welcome back, {{name}}', { name: first }) : t('Welcome back')}
        </Text>
        <Button title={t('Sign in with {{method}}', { method: name })} icon={kind === 'FINGERPRINT' ? FingerprintIcon : ScanFaceIcon} onPress={unlock} />
        <Pressable onPress={() => signOut('forget')} accessibilityRole="button" hitSlop={8} style={{ alignSelf: 'center', paddingVertical: SPACE.sm }}>
          <Text size="sm" weight="600" style={{ color: c.primary }}>
            {t('Use password instead')}
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  hero: { paddingHorizontal: SPACE.xl, paddingTop: 48, paddingBottom: 36, gap: SPACE.sm, alignItems: 'flex-start' },
  sheet: { flex: 1, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: SPACE.xl, gap: SPACE.lg },
});
