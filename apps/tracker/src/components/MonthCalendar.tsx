import { useFocusEffect } from 'expo-router';
import { ChevronLeft, ChevronRight, FileDown } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError, type PhoneAttendanceMonth } from '@/lib/api';
import { getToken } from '@/lib/state';
import { S, serverText } from '@/lib/strings';
import { useColors } from '@/lib/theme';
import { Card } from './ui';

const MAX_BACK = 3;
const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const shift = (m: string, by: number) => {
  const [y, mo] = m.split('-').map(Number);
  return ym(new Date(y, mo - 1 + by, 1));
};

type Kind = 'present' | 'late' | 'half' | 'absent' | 'off' | 'leave' | 'holiday' | 'none';

/**
 * The employee's own month (GET /attendance/month): a day per square coloured present / late / half day / absent /
 * off, with totals. This month and the 3 before; hidden on servers without the endpoint.
 */
export function MonthCalendar() {
  const c = useColors();
  const thisMonth = ym(new Date());
  const [month, setMonth] = useState(thisMonth);
  const [data, setData] = useState<PhoneAttendanceMonth | null>(null);
  const [loading, setLoading] = useState(false);
  const [missing, setMissing] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);

  const load = useCallback(async (m: string) => {
    setLoading(true);
    try {
      const token = await getToken();
      if (!token) return;
      setData(await api.attendanceMonth(token, m));
      setMissing(false);
    } catch {
      // Older server (no endpoint) or offline: keep what is shown; nothing at all on first load.
      setMissing(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load(month);
    }, [load, month]),
  );

  // My month as a PDF: a one-time link the browser opens (and can save or share).
  const downloadPdf = async () => {
    setPdfBusy(true);
    try {
      const token = await getToken();
      if (token) await Linking.openURL(await api.monthPdfUrl(token, month));
    } catch (e) {
      Alert.alert(S.downloadPdf, e instanceof ApiError ? serverText(e.message) : e instanceof Error ? e.message : String(e));
    } finally {
      setPdfBusy(false);
    }
  };

  if (missing && !data) return null;
  if (data && !data.enabled) return null;

  const tone: Record<Kind, { bg: string; fg: string }> = {
    present: { bg: c.successSoft, fg: c.successText },
    late: { bg: c.accentSoft, fg: c.accentText },
    half: { bg: c.primarySoft, fg: c.primary },
    absent: { bg: c.dangerSoft, fg: c.danger },
    off: { bg: c.idleSoft, fg: c.muted },
    leave: { bg: c.idleSoft, fg: c.primary },
    holiday: { bg: c.accentSoft, fg: c.accentText },
    none: { bg: 'transparent', fg: c.muted },
  };
  const byDay = new Map((data?.days ?? []).map((d) => [d.day, d]));
  const [y, mo] = month.split('-').map(Number);
  const daysIn = new Date(y, mo, 0).getDate();
  const lead = (new Date(y, mo - 1, 1).getDay() + 6) % 7; // Monday first
  const today = new Date();
  const todayKey = `${ym(today)}-${String(today.getDate()).padStart(2, '0')}`;
  const cells: { key: string; n: string; kind: Kind; today: boolean }[] = [];
  for (let i = 0; i < lead; i++) cells.push({ key: `b${i}`, n: '', kind: 'none', today: false });
  for (let d = 1; d <= daysIn; d++) {
    const key = `${month}-${String(d).padStart(2, '0')}`;
    const r = byDay.get(key);
    const kind: Kind = !r ? 'none' : r.holiday && r.status === 'DAY_OFF' ? 'holiday' : r.leave && !r.leaveHalf && r.status === 'DAY_OFF' ? 'leave' : r.halfDay ? 'half' : r.status === 'PRESENT' ? 'present' : r.status === 'LATE' ? 'late' : r.status === 'ABSENT' ? 'absent' : r.status === 'DAY_OFF' ? 'off' : 'none';
    cells.push({ key, n: String(d), kind, today: key === todayKey });
  }
  const label = new Date(y, mo - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const canBack = month > shift(thisMonth, -MAX_BACK);
  const canNext = month < thisMonth;
  const t = data?.totals;

  return (
    <Card style={{ gap: 12 }}>
      <View style={styles.head}>
        <Pressable accessibilityRole="button" accessibilityLabel={S.prevMonth} disabled={!canBack} onPress={() => setMonth(shift(month, -1))} hitSlop={8} style={[styles.nav, !canBack && { opacity: 0.3 }]}>
          <ChevronLeft color={c.text} size={22} />
        </Pressable>
        <Text style={[styles.title, { color: c.text }]}>{label}</Text>
        {loading ? <ActivityIndicator size="small" color={c.primary} /> : null}
        <Pressable accessibilityRole="button" accessibilityLabel={S.nextMonth} disabled={!canNext} onPress={() => setMonth(shift(month, 1))} hitSlop={8} style={[styles.nav, !canNext && { opacity: 0.3 }]}>
          <ChevronRight color={c.text} size={22} />
        </Pressable>
      </View>
      <View style={styles.grid}>
        {S.weekdaysShort.map((w, i) => (
          <Text key={`w${i}`} style={[styles.wd, { color: c.muted }]}>
            {w}
          </Text>
        ))}
        {cells.map((cell) => (
          <View
            key={cell.key}
            style={[styles.cell, { backgroundColor: cell.today ? c.primary : tone[cell.kind].bg }]}
            accessible={!!cell.n}
            accessibilityLabel={cell.n ? `${cell.n} ${S.dayKinds[cell.kind]}` : undefined}
          >
            <Text style={[styles.n, { color: cell.today ? '#ffffff' : tone[cell.kind].fg }]}>{cell.n}</Text>
          </View>
        ))}
      </View>
      {t ? (
        <View style={[styles.totals, { borderTopColor: c.divider }]}>
          {(
            [
              [t.present, S.dayKinds.present, c.successText],
              [t.late, S.dayKinds.late, c.accentText],
              [t.halfDay, S.dayKinds.half, c.primary],
              [t.absent, S.dayKinds.absent, c.danger],
              ...(t.leave ? ([[t.leave, S.dayKinds.leave, c.primary]] as const) : []),
              ...(t.holiday ? ([[t.holiday, S.dayKinds.holiday, c.accentText]] as const) : []),
            ] as const
          ).map(([n, l, color]) => (
            <View key={l} style={styles.total}>
              <Text style={[styles.totalN, { color }]}>{n}</Text>
              <Text style={[styles.totalL, { color: c.muted }]}>{l}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {data?.days.length ? (
        <Pressable accessibilityRole="button" disabled={pdfBusy} onPress={() => void downloadPdf()} style={[styles.pdf, { borderColor: c.border, opacity: pdfBusy ? 0.5 : 1 }]}>
          {pdfBusy ? <ActivityIndicator size="small" color={c.primary} /> : <FileDown color={c.primary} size={18} />}
          <Text style={{ color: c.primary, fontWeight: '700', fontSize: 14 }}>{S.downloadPdf}</Text>
        </Pressable>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  nav: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 6 },
  wd: { width: `${100 / 7}%`, textAlign: 'center', fontSize: 11, fontWeight: '700' },
  cell: { width: `${100 / 7 - 1.5}%`, marginHorizontal: '0.75%', height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  n: { fontSize: 13, fontWeight: '700' },
  totals: { flexDirection: 'row', borderTopWidth: 1, paddingTop: 10 },
  total: { flex: 1, alignItems: 'center', gap: 2 },
  totalN: { fontSize: 18, fontWeight: '800' },
  totalL: { fontSize: 11 },
  pdf: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderRadius: 10, minHeight: 44 },
});
