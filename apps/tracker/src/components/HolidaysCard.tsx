import { useFocusEffect } from 'expo-router';
import { PartyPopper } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { getToken } from '@/lib/state';
import { S } from '@/lib/strings';
import { useColors } from '@/lib/theme';
import { Card } from './ui';

const showDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** The company's coming holidays (first 3, "See all" shows the rest). Hidden on older servers and when none are set. */
export function HolidaysCard() {
  const c = useColors();
  const [list, setList] = useState<{ day: string; name: string }[] | null>(null);
  const [all, setAll] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        const token = await getToken();
        if (!token) return;
        const r = await api.holidays(token).catch(() => null);
        if (r) setList(r.holidays);
      })();
    }, []),
  );

  if (!list?.length) return null;
  const next = list[0];
  const daysTo = Math.round((Date.parse(`${next.day}T00:00:00Z`) - Date.parse(`${new Date().toLocaleDateString('en-CA')}T00:00:00Z`)) / 86_400_000);
  return (
    <Card style={{ gap: 10 }}>
      <View style={styles.head}>
        <View style={[styles.icon, { backgroundColor: c.accentSoft }]}>
          <PartyPopper color={c.accentText} size={20} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.name, { color: c.text, fontWeight: '700' }]} numberOfLines={2}>
            {S.nextHoliday(next.name)}
          </Text>
          <Text style={{ color: c.muted, fontSize: 13 }}>{`${showDay(next.day)} · ${S.inDays(daysTo)}`}</Text>
        </View>
        {list.length > 1 && !all ? (
          <Pressable accessibilityRole="button" onPress={() => setAll(true)} hitSlop={8}>
            <Text style={{ color: c.primary, fontWeight: '700', fontSize: 14 }}>{S.seeAll}</Text>
          </Pressable>
        ) : null}
      </View>
      {all
        ? list.slice(1).map((h) => (
            <View key={`${h.day}${h.name}`} style={[styles.row, { borderTopColor: c.divider }]}>
              <Text style={[styles.day, { color: c.accentText }]}>{showDay(h.day)}</Text>
              <Text style={[styles.name, { color: c.text }]} numberOfLines={2}>
                {h.name}
              </Text>
            </View>
          ))
        : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  icon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', gap: 12, borderTopWidth: 1, paddingTop: 8, alignItems: 'center' },
  day: { width: 110, fontSize: 14, fontWeight: '700' },
  name: { flex: 1, fontSize: 15 },
});
