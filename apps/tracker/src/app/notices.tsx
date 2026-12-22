import { Stack } from 'expo-router';
import { ScrollView, StyleSheet } from 'react-native';
import { NoticeRow, useNotices } from '@/components/NoticesCard';
import { Body, Card } from '@/components/ui';
import { S } from '@/lib/strings';
import { useColors } from '@/lib/theme';

/** All current notices from the company, important first. */
export default function NoticesScreen() {
  const c = useColors();
  const [list] = useNotices();
  return (
    <ScrollView style={{ backgroundColor: c.background }} contentContainerStyle={styles.scroll}>
      <Stack.Screen options={{ title: S.noticesTitle }} />
      <Card style={{ gap: 4 }}>{list.length ? list.map((n, i) => <NoticeRow key={n.id} n={n} divider={i > 0} />) : <Body muted>{S.noNotices}</Body>}</Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 32 },
});
