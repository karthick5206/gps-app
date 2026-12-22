import { Download } from 'lucide-react-native';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { APP_VERSION } from '@/lib/device';
import { store } from '@/lib/state';
import { S } from '@/lib/strings';
import { useColors } from '@/lib/theme';
import { Body, Button, Card, Title } from './ui';

/** -1 / 0 / 1 for dotted versions ("1.9.0" < "1.10.0"). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/**
 * Home: asks to update when the server says this version is too old (firm card) or a newer one is out (one line).
 * Never blocks the app. Nothing on servers that don't send versions.
 */
export function UpdatePrompt() {
  const c = useColors();
  const info = store.session()?.app;
  if (!info) return null;
  const open = () => void Linking.openURL(info.url).catch(() => undefined);
  if (info.minVersion && compareVersions(APP_VERSION, info.minVersion) < 0) {
    return (
      <Card tone="warn" style={{ gap: 10 }}>
        <View style={styles.head}>
          <Download color={c.accentText} size={22} />
          <Title>{S.updateFirmTitle}</Title>
        </View>
        <Body>{S.updateFirmBody}</Body>
        <Button title={S.updateButton} variant="accent" onPress={open} />
      </Card>
    );
  }
  if (info.latestVersion && compareVersions(APP_VERSION, info.latestVersion) < 0) {
    return (
      <Pressable accessibilityRole="button" onPress={open} style={[styles.gentle, { borderColor: c.border, backgroundColor: c.card }]}>
        <Download color={c.primary} size={18} />
        <Text style={{ flex: 1, color: c.text, fontSize: 14 }}>{S.updateGentle(info.latestVersion)}</Text>
        <Text style={{ color: c.primary, fontWeight: '700', fontSize: 14 }}>{S.updateButton}</Text>
      </Pressable>
    );
  }
  return null;
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  gentle: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, minHeight: 48 },
});
