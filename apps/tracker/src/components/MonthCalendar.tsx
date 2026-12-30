import { router, useFocusEffect } from 'expo-router';
import { ChevronLeft, ChevronRight, FileDown, X } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api, ApiError, type PhoneAttendanceMonth, type PhoneMonthDay } from '@/lib/api';
import { clock, CODE_TONE, DAY_CODES, dayCode, type DayCode, hoursText, minutesOf } from '@/lib/day-code';
import { getToken } from '@/lib/state';
import { S, serverText } from '@/lib/strings';
import { type Colors, useColors } from '@/lib/theme';
import { Card } from './ui';

const MAX_BACK = 3;
const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const shift = (m: string, by: number) => {
  const [y, mo] = m.split('-').map(Number);
  return ym(new Date(y, mo - 1 + by, 1));
};
const longDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Soft background + strong text for a letter. */
function toneOf(c: Colors, code: DayCode): { bg: string; fg: string } {
  if (!code) return { bg: 'transparent', fg: c.muted };
  switch (CODE_TONE[code]) {
    case 'success':
      return { bg: c.successSoft, fg: c.successText };
    case 'accent':
      return { bg: c.accentSoft, fg: c.accentText };
    case 'primary':
      return { bg: c.primarySoft, fg: c.primary };
    case 'danger':
      return { bg: c.dangerSoft, fg: c.dangerText };
    case 'info':
      return { bg: c.primarySoft, fg: c.text };
    default:
      return { bg: c.idleSoft, fg: c.muted };
  }
}

/** The short note for a day in the list and the day sheet (leave name, holiday, permission, waiting correction…). */
function dayNote(d: PhoneMonthDay): string | null {
  if (d.correctionWaiting) return S.correctionWaitingShort;
  if (d.holiday) return d.holiday;
  if (d.leave) return d.leaveHalf ? `${d.leave} · ${S.dayKinds.half}` : d.leave;
  if ((d.permissionMin ?? 0) > 0) return S.permissionFor(hoursText(d.permissionMin ?? 0));
  if ((d.onDutyMin ?? 0) > 0) return S.onDutyFor(hoursText(d.onDutyMin ?? 0));
  if (d.status === 'LATE' && d.lateMin > 0) return S.lateBy(hoursText(d.lateMin));
  if (d.corrected) return S.correctedShort;
  return null;
}

/**
 * The employee's own month (GET /attendance/month): a letter per day (P, LT, HD, PR, L, A, H, WO, WFH, OD) with a
 * legend and totals, or the same month as a list. Tap a day for its times and "Ask for correction". This month and
 * the 3 before; hidden on servers without the endpoint.
 */
export function MonthCalendar() {
  const c = useColors();
  const thisMonth = ym(new Date());
  const [month, setMonth] = useState(thisMonth);
  const [data, setData] = useState<PhoneAttendanceMonth | null>(null);
  const [loading, setLoading] = useState(false);
  const [missing, setMissing] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [view, setView] = useState<'cal' | 'list'>('cal');
  const [open, setOpen] = useState<PhoneMonthDay | null>(null);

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

  const byDay = new Map((data?.days ?? []).map((d) => [d.day, d]));
  const [y, mo] = month.split('-').map(Number);
  const daysIn = new Date(y, mo, 0).getDate();
  const lead = (new Date(y, mo - 1, 1).getDay() + 6) % 7; // Monday first
  const today = new Date();
  const todayKey = `${ym(today)}-${String(today.getDate()).padStart(2, '0')}`;
  const cells: { key: string; n: string; code: DayCode; today: boolean; day?: PhoneMonthDay }[] = [];
  for (let i = 0; i < lead; i++) cells.push({ key: `b${i}`, n: '', code: '', today: false });
  for (let d = 1; d <= daysIn; d++) {
    const key = `${month}-${String(d).padStart(2, '0')}`;
    const r = byDay.get(key);
    cells.push({ key, n: String(d), code: dayCode(r), today: key === todayKey, day: r });
  }
  const label = new Date(y, mo - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const canBack = month > shift(thisMonth, -MAX_BACK);
  const canNext = month < thisMonth;
  const t = data?.totals;
  const listDays = [...(data?.days ?? [])].filter((d) => dayCode(d)).reverse();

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

      <View style={[styles.seg, { backgroundColor: c.idleSoft }]}>
        {(
          [
            ['cal', S.calendarView],
            ['list', S.listView],
          ] as const
        ).map(([k, l]) => (
          <Pressable key={k} accessibilityRole="button" accessibilityState={{ selected: view === k }} onPress={() => setView(k)} style={[styles.segBtn, view === k && { backgroundColor: c.card }]}>
            <Text style={{ color: view === k ? c.primary : c.muted, fontWeight: '700', fontSize: 14 }}>{l}</Text>
          </Pressable>
        ))}
      </View>

      {view === 'cal' ? (
        <>
          <View style={styles.grid}>
            {S.weekdaysShort.map((w, i) => (
              <Text key={`w${i}`} style={[styles.wd, { color: c.muted }]}>
                {w}
              </Text>
            ))}
            {cells.map((cell) => {
              const tone = toneOf(c, cell.code);
              const canOpen = !!cell.day && !!cell.code;
              return (
                <Pressable
                  key={cell.key}
                  disabled={!canOpen}
                  onPress={() => cell.day && setOpen(cell.day)}
                  style={[styles.cell, { backgroundColor: tone.bg, borderColor: cell.today ? c.primary : 'transparent' }]}
                  accessible={!!cell.n}
                  accessibilityRole={canOpen ? 'button' : undefined}
                  accessibilityLabel={cell.n ? `${cell.n} ${cell.code ? S.dayCodeNames[cell.code as Exclude<DayCode, ''>] : ''}` : undefined}
                >
                  <Text style={[styles.n, { color: c.muted }]}>{cell.n}</Text>
                  <Text style={[styles.code, { color: tone.fg }]}>{cell.code}</Text>
                  {cell.day?.correctionWaiting ? <View style={[styles.dot, { backgroundColor: c.accent }]} /> : null}
                </Pressable>
              );
            })}
          </View>
          <View style={styles.legend}>
            {DAY_CODES.map((k) => {
              const tone = toneOf(c, k);
              return (
                <View key={k} style={styles.legendItem}>
                  <Text style={[styles.legendCode, { backgroundColor: tone.bg, color: tone.fg }]}>{k}</Text>
                  <Text style={{ color: c.muted, fontSize: 12 }}>{S.dayCodeNames[k]}</Text>
                </View>
              );
            })}
          </View>
          <Text style={{ color: c.muted, fontSize: 12 }}>{S.tapDayHint}</Text>
        </>
      ) : (
        <View>
          {listDays.length ? (
            listDays.map((d) => {
              const code = dayCode(d);
              const tone = toneOf(c, code);
              const inT = clock(d.firstIn);
              const outT = clock(d.lastOut);
              const note = dayNote(d);
              return (
                <Pressable key={d.day} accessibilityRole="button" onPress={() => setOpen(d)} style={[styles.row, { borderBottomColor: c.divider }]}>
                  <Text style={[styles.rowCode, { backgroundColor: tone.bg, color: tone.fg }]}>{code}</Text>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: c.text, fontWeight: '700', fontSize: 14 }}>{longDay(d.day)}</Text>
                    <Text style={{ color: c.muted, fontSize: 12 }}>{[inT || outT ? `${inT ?? '—'} – ${outT ?? '—'}` : null, note].filter(Boolean).join(' · ')}</Text>
                  </View>
                  {d.workedMin > 0 ? <Text style={{ color: c.text, fontWeight: '700', fontSize: 13 }}>{hoursText(d.workedMin)}</Text> : null}
                </Pressable>
              );
            })
          ) : (
            <Text style={{ color: c.muted }}>{S.noDaysYet}</Text>
          )}
        </View>
      )}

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

      <DaySheet day={open} onClose={() => setOpen(null)} />
    </Card>
  );
}

/** One day: times, hours, shift, place, time away, and "Ask for correction" (opens the request form for that day). */
function DaySheet({ day, onClose }: { day: PhoneMonthDay | null; onClose: () => void }) {
  const c = useColors();
  if (!day) return null;
  const code = dayCode(day);
  const tone = toneOf(c, code);
  const inT = clock(day.firstIn);
  const outT = clock(day.lastOut);
  const note = dayNote(day);
  const rows: [string, string][] = [];
  if (inT || outT) {
    rows.push([S.checkInLabel, inT ?? '—']);
    rows.push([S.checkOutLabel, outT ?? '—']);
  }
  if (day.workedMin > 0) rows.push([S.workedLabel, hoursText(day.workedMin)]);
  if (day.shift) rows.push([S.shiftLabel, day.shift]);
  if (day.site) rows.push([S.placeLabel, day.site]);
  if ((day.officialMin ?? 0) > 0) rows.push([S.awayForWork, hoursText(day.officialMin ?? 0)]);
  if ((day.personalMin ?? 0) + (day.unexplainedMin ?? 0) > 0) rows.push([S.awayOwn, hoursText((day.personalMin ?? 0) + (day.unexplainedMin ?? 0))]);
  // A correction makes sense for a worked or missed day, not for leave / holiday / week off.
  const canCorrect = !day.correctionWaiting && code !== 'H' && code !== 'L' && code !== 'WO';
  const ask = () => {
    onClose();
    const inMin = minutesOf(day.firstIn);
    const outMin = minutesOf(day.lastOut);
    router.push({ pathname: '/request', params: { kind: 'CORRECTION', day: day.day, ...(inMin !== null ? { inMin: String(inMin) } : {}), ...(outMin !== null ? { outMin: String(outMin) } : {}) } });
  };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={S.closeShort} />
      <View style={[styles.sheet, { backgroundColor: c.card }]}>
        <View style={[styles.grab, { backgroundColor: c.border }]} />
        <View style={styles.sheetHead}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ color: c.text, fontSize: 20, fontWeight: '800' }}>{longDay(day.day)}</Text>
            {code ? <Text style={[styles.sheetTag, { backgroundColor: tone.bg, color: tone.fg }]}>{`${code} · ${S.dayCodeNames[code as Exclude<DayCode, ''>]}`}</Text> : null}
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={S.closeShort} onPress={onClose} hitSlop={10}>
            <X color={c.muted} size={24} />
          </Pressable>
        </View>
        <ScrollView style={{ maxHeight: 360 }}>
          {note ? <Text style={{ color: day.correctionWaiting ? c.accentText : c.muted, fontSize: 14, marginBottom: 8 }}>{note}</Text> : null}
          {rows.map(([k, v]) => (
            <View key={k} style={[styles.kv, { borderBottomColor: c.divider }]}>
              <Text style={{ color: c.muted, fontSize: 15 }}>{k}</Text>
              <Text style={{ color: c.text, fontSize: 15, fontWeight: '700', flexShrink: 1, textAlign: 'right' }}>{v}</Text>
            </View>
          ))}
        </ScrollView>
        {canCorrect ? (
          <>
            <Text style={{ color: c.muted, fontSize: 13, marginTop: 12 }}>{S.wrongAsk}</Text>
            <Pressable accessibilityRole="button" onPress={ask} style={[styles.askBtn, { borderColor: c.primary }]}>
              <Text style={{ color: c.primary, fontSize: 16, fontWeight: '800' }}>{S.askCorrection}</Text>
            </Pressable>
          </>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  nav: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  seg: { flexDirection: 'row', borderRadius: 12, padding: 4, gap: 4 },
  segBtn: { flex: 1, minHeight: 40, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 6 },
  wd: { width: `${100 / 7}%`, textAlign: 'center', fontSize: 11, fontWeight: '700' },
  cell: { width: `${100 / 7 - 1.5}%`, marginHorizontal: '0.75%', height: 46, borderRadius: 8, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  n: { fontSize: 10, fontWeight: '600' },
  code: { fontSize: 13, fontWeight: '800' },
  dot: { position: 'absolute', top: 3, right: 3, width: 6, height: 6, borderRadius: 3 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendCode: { fontSize: 11, fontWeight: '800', paddingHorizontal: 5, paddingVertical: 2, borderRadius: 5, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, minHeight: 48 },
  rowCode: { width: 40, textAlign: 'center', fontSize: 13, fontWeight: '800', paddingVertical: 6, borderRadius: 8, overflow: 'hidden' },
  totals: { flexDirection: 'row', borderTopWidth: 1, paddingTop: 10 },
  total: { flex: 1, alignItems: 'center', gap: 2 },
  totalN: { fontSize: 18, fontWeight: '800' },
  totalL: { fontSize: 11 },
  pdf: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderRadius: 10, minHeight: 44 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, paddingBottom: 30 },
  grab: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, marginBottom: 12 },
  sheetHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 10 },
  sheetTag: { alignSelf: 'flex-start', fontSize: 13, fontWeight: '700', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, overflow: 'hidden' },
  kv: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 10, borderBottomWidth: 1 },
  askBtn: { marginTop: 8, minHeight: 52, borderRadius: 14, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
});
