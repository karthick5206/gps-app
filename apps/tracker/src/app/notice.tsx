import { Stack, useLocalSearchParams } from 'expo-router';
import { Pin } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Body, Button, Card, Chip } from '@/components/ui';
import { api, type PhoneNotice } from '@/lib/api';
import { getToken } from '@/lib/state';
import { S, serverText } from '@/lib/strings';
import { useColors } from '@/lib/theme';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** One notice in full (?id=); opening it tells the company it was seen. */
export default function NoticeScreen() {
  const c = useColors();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [n, setN] = useState<PhoneNotice | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const ack = async () => {
    if (!n) return;
    setBusy(true);
    try {
      const token = await getToken();
      if (token) await api.noticeAck(token, n.id);
      setN({ ...n, acked: true, seen: true });
    } catch (e) {
      Alert.alert(S.noticesTitle, e instanceof Error ? serverText(e.message) : String(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void (async () => {
      const token = await getToken();
      if (!token || !id) return setN(null);
      const r = await api.notices(token).catch(() => null);
      const found = r?.notices.find((x) => x.id === id) ?? null;
      setN(found);
      if (found && !found.seen) await api.noticeSeen(token, found.id).catch(() => undefined);
    })();
  }, [id]);

  return (
    <ScrollView style={{ backgroundColor: c.background }} contentContainerStyle={styles.scroll}>
      <Stack.Screen options={{ title: S.noticesTitle }} />
      {n === undefined ? (
        <ActivityIndicator color={c.primary} />
      ) : n === null ? (
        <Card>
          <Body muted>{S.noNotices}</Body>
        </Card>
      ) : (
        <Card style={{ gap: 10 }}>
          <View style={styles.head}>
            {n.important ? <Pin color={c.danger} size={18} /> : null}
            <Text style={[styles.title, { color: c.text }]}>{n.title}</Text>
          </View>
          {n.important ? <Chip label={S.noticeImportant} tone="danger" style={{ alignSelf: 'flex-start' }} /> : null}
          <Text style={[styles.meta, { color: c.muted }]}>{when(n.startsAt)}</Text>
          <Text selectable style={[styles.body, { color: c.text }]}>
            {n.body}
          </Text>
          {n.mustRead ? (
            n.acked ? (
              <Chip label={S.noticeAcked} tone="success" style={{ alignSelf: 'flex-start' }} />
            ) : (
              <Button title={S.noticeAck} onPress={() => void ack()} busy={busy} disabled={busy} />
            )
          ) : null}
        </Card>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 32 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  title: { flex: 1, fontSize: 20, fontWeight: '800' },
  meta: { fontSize: 13 },
  body: { fontSize: 16, lineHeight: 24 },
});
