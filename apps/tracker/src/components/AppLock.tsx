import { Fingerprint, ScanFace } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SosBar, SosOverlay, type SosPhase } from '@/components/SosBar';
import { appLock, lockName, useAppLock } from '@/lib/applock';
import { store } from '@/lib/state';
import { useColors } from '@/lib/theme';

/** Covers the app while locked: unlock with fingerprint / face. SOS stays one hold away, even locked. */
export function AppLockScreen() {
  const c = useColors();
  const { locked, kind } = useAppLock();
  const [sos, setSos] = useState<SosPhase>({ kind: 'idle' });
  useEffect(() => {
    if (!locked) return;
    const id = setTimeout(() => void appLock.unlock(), 300);
    return () => clearTimeout(id);
  }, [locked]);
  if (!locked) return null;
  const Icon = kind === 'FACE' ? ScanFace : Fingerprint;
  const first = store.session()?.objectName?.split(' ')[0];
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.background, zIndex: 1000 }]}>
      <SafeAreaView style={{ flex: 1 }}>
        <View style={[styles.top, { backgroundColor: c.header }]}>
          <Text style={styles.brand}>VeeTrax Tracker</Text>
          <Text style={styles.hello}>{first ? `Welcome back, ${first}` : 'Welcome back'}</Text>
        </View>
        <View style={styles.middle}>
          <Pressable accessibilityRole="button" onPress={() => void appLock.unlock()} style={({ pressed }) => [styles.unlock, { backgroundColor: c.primary, opacity: pressed ? 0.85 : 1 }]}>
            <Icon color="#fff" size={22} />
            <Text style={styles.unlockText}>{`Unlock with ${lockName(kind)}`}</Text>
          </Pressable>
          <Text style={{ color: c.muted, textAlign: 'center', fontSize: 14 }}>Tracking keeps running while the app is locked.</Text>
        </View>
        <View style={{ padding: 16 }}>
          <SosBar phase={sos} onPhase={setSos} />
        </View>
      </SafeAreaView>
      <SosOverlay phase={sos} onPhase={setSos} />
    </View>
  );
}

const styles = StyleSheet.create({
  top: { paddingHorizontal: 20, paddingTop: 28, paddingBottom: 28, gap: 6 },
  brand: { color: '#fff', fontSize: 24, fontWeight: '800' },
  hello: { color: '#d1fae5', fontSize: 16 },
  middle: { flex: 1, justifyContent: 'center', padding: 24, gap: 14 },
  unlock: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, borderRadius: 14, paddingVertical: 16 },
  unlockText: { color: '#fff', fontSize: 17, fontWeight: '700' },
});
