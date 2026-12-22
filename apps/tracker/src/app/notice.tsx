import { Stack, useLocalSearchParams } from 'expo-router';
import { Pin } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Body, Card, Chip } from '@/components/ui';
import { api, type PhoneNotice } from '@/lib/api';
import { getToken } from '@/lib/state';
import { S } from '@/lib/strings';
import { useColors } from '@/lib/theme';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** One notice in full (?id=); opening it tells the company it was seen. */
export default function NoticeScreen() {
  const c = useColors();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [n, setN] = useState<PhoneNotice | null | undefined>(undefined);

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
