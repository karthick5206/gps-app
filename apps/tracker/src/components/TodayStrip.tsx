import { router, useFocusEffect } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, type PhoneAttendance } from '@/lib/api';
import { getToken } from '@/lib/state';
import { S } from '@/lib/strings';
import { useColors } from '@/lib/theme';

const REFRESH_MS = 60_000;
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
const clock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
/** "7 h 40 m", "45 m". */
const hm = (min: number) => {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? `${h} h ${m} m` : `${m} m`;
};

/** Today's attendance for the home screen (GET /attendance), refreshed every minute and on focus; null until loaded. */
export function useTodayAttendance(): PhoneAttendance | null {
  const [a, setA] = useState<PhoneAttendance | null>(null);
  const refresh = useCallback(async () => {
    const token = await getToken();
    const next = token ? await api.attendance(token).catch(() => null) : null;
    if (next) setA(next);
  }, []);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => AppState.currentState === 'active' && void refresh(), REFRESH_MS);
    return () => clearInterval(t);
  }, [refresh]);
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );
  return a;
}

/** Three figures under the tracking status: checked in, worked so far, today's shift. Only when attendance is on. */
export function TodayStrip({ a }: { a: PhoneAttendance | null }) {
  const c = useColors();
  if (!a?.enabled) return null;
  const shift = a.shiftStartMin !== undefined && a.shiftEndMin !== undefined ? `${clock(a.shiftStartMin)}–${clock(a.shiftEndMin)}` : '—';
  const cells: [string, string][] = [
    [S.checkedInShort, a.firstIn ? time(a.firstIn) : S.notYet],
    [S.workedShort, a.firstIn && a.workedMin !== undefined ? hm(a.workedMin) : '—'],
    [S.shiftShort, shift],
  ];
  return (
    <Pressable accessibilityRole="button" accessibilityHint={S.openAttendance} onPress={() => router.navigate('/attendance')} style={({ pressed }) => [styles.row, { borderTopColor: c.divider, opacity: pressed ? 0.7 : 1 }]}>
      {cells.map(([label, value]) => (
        <View key={label} style={styles.cell} accessible accessibilityLabel={`${label}: ${value}`}>
          <Text style={[styles.label, { color: c.muted }]}>{label}</Text>
          <Text style={[styles.value, { color: c.text }]} numberOfLines={1} adjustsFontSizeToFit>
            {value}
          </Text>
        </View>
      ))}
      <ChevronRight color={c.muted} size={20} style={{ alignSelf: 'center' }} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, borderTopWidth: 1, paddingTop: 12 },
  cell: { flex: 1, gap: 2 },
  label: { fontSize: 12, fontWeight: '600' },
  value: { fontSize: 18, fontWeight: '800', fontVariant: ['tabular-nums'] },
});
