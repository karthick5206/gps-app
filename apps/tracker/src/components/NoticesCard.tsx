import { router, useFocusEffect } from 'expo-router';
import { Megaphone, Pin } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { api, type PhoneNotice } from '@/lib/api';
import { getToken } from '@/lib/state';
import { S } from '@/lib/strings';
import { useColors } from '@/lib/theme';
import { Card, Chip, Title } from './ui';

/** Notices from the company admin, important first: loads them (empty on older servers). */
export function useNotices(): [PhoneNotice[], () => void] {
  const [list, setList] = useState<PhoneNotice[]>([]);
  const load = useCallback(() => {
    void (async () => {
      const token = await getToken();
      if (!token) return;
      const r = await api.notices(token).catch(() => null);
      if (r) setList(r.notices);
    })();
  }, []);
  useFocusEffect(load);
  return [list, load];
}

/** One notice line: title, two lines of text, Important / New tags. Tap opens the whole notice. */
export function NoticeRow({ n, divider = true }: { n: PhoneNotice; divider?: boolean }) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/notice', params: { id: n.id } })}
      style={({ pressed }) => [styles.row, divider && { borderTopWidth: 1, borderTopColor: c.divider }, { opacity: pressed ? 0.8 : 1 }]}
    >
      <View style={styles.rowHead}>
        {n.important ? <Pin color={c.danger} size={16} /> : null}
        <Text style={[styles.title, { color: c.text, fontWeight: n.seen ? '600' : '800' }]} numberOfLines={2}>
          {n.title}
        </Text>
        {n.mustRead && !n.acked ? <Chip label={S.noticeMustRead} tone="danger" /> : n.important ? <Chip label={S.noticeImportant} tone="danger" /> : !n.seen ? <Chip label={S.noticeNew} tone="primary" /> : null}
      </View>
      <Text style={[styles.body, { color: c.muted }]} numberOfLines={2}>
        {n.body}
      </Text>
    </Pressable>
  );
}

/**
 * Home: current notices from the company (important ones pinned, unread highlighted), at most 2 with "See all".
 * Hidden when there are none.
 */
export function NoticesCard() {
  const c = useColors();
  const [list] = useNotices();
  if (!list.length) return null;
  const unseen = list.some((n) => !n.seen || n.important || (n.mustRead && !n.acked));
  return (
    <Card style={[{ gap: 8 }, unseen && { borderWidth: 1.5, borderColor: c.primary }]}>
      <View style={styles.head}>
        <Megaphone color={c.primary} size={20} />
        <Title>{S.noticesTitle}</Title>
        <View style={{ flex: 1 }} />
        {list.length > 2 ? (
          <Pressable accessibilityRole="button" onPress={() => router.push('/notices')} hitSlop={8}>
            <Text style={{ color: c.primary, fontWeight: '700', fontSize: 14 }}>{S.seeAll}</Text>
          </Pressable>
        ) : null}
      </View>
      {list.slice(0, 2).map((n, i) => (
        <NoticeRow key={n.id} n={n} divider={i > 0} />
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  row: { gap: 4, paddingTop: 8, minHeight: 44 },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { flex: 1, fontSize: 15 },
  body: { fontSize: 14, lineHeight: 20 },
});
