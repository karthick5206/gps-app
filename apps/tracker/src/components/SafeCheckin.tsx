import { House, ShieldCheck, type LucideIcon } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError } from '@/lib/api';
import { getToken, hasFeature, useStoreVersion } from '@/lib/state';
import { S, serverText } from '@/lib/strings';
import { useColors } from '@/lib/theme';

/**
 * "I'm safe" / "Reached home" on personal and family phones (safeCheckin add-on): the account gets an alert with the
 * phone's last location. Hidden while the add-on is off.
 */
export function SafeCheckin() {
  useStoreVersion();
  const c = useColors();
  const [busy, setBusy] = useState<'SAFE' | 'HOME' | null>(null);
  const [sent, setSent] = useState<'SAFE' | 'HOME' | null>(null);
  if (!hasFeature('safeCheckin')) return null;

  const send = async (kind: 'SAFE' | 'HOME') => {
    setBusy(kind);
    try {
      const token = await getToken();
      if (!token) return;
      await api.safeCheckin(token, kind);
      setSent(kind);
    } catch (e) {
      Alert.alert(S.safeTitle, e instanceof ApiError ? serverText(e.message) : S.safeFailed);
    } finally {
      setBusy(null);
    }
  };

  const button = (kind: 'SAFE' | 'HOME', Icon: LucideIcon, label: string, color: string) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={!!busy}
      onPress={() => void send(kind)}
      style={({ pressed }) => [styles.button, { backgroundColor: color, opacity: pressed || busy === kind ? 0.75 : 1 }]}
    >
      <Icon color="#ffffff" size={30} strokeWidth={2.2} />
      <Text style={styles.label}>{busy === kind ? '…' : label}</Text>
    </Pressable>
  );

  return (
    <View style={{ gap: 8 }}>
      <Text style={[styles.section, { color: c.muted }]}>{S.safeTitle}</Text>
      <View style={styles.row}>
        {button('SAFE', ShieldCheck, S.safeButton, c.success)}
        {button('HOME', House, S.homeButton, c.primary)}
      </View>
      <Text style={[styles.hint, { color: sent ? c.successText : c.muted }]}>{sent ? S.safeSent : S.safeHint}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { fontSize: 13, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
  row: { flexDirection: 'row', gap: 12 },
  button: { flex: 1, minHeight: 104, borderRadius: 16, alignItems: 'center', justifyContent: 'center', gap: 8 },
  label: { color: '#ffffff', fontSize: 16, fontWeight: '800', textAlign: 'center' },
  hint: { fontSize: 12 },
});
