import { useFocusEffect } from 'expo-router';
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Body, Card, Chip } from '@/components/ui';
import { NetworkError } from '@/lib/api';
import { JS, inr, jobsApi, statusTone, windowText, type Job, type JobHistory } from '@/lib/jobs';
import { getToken } from '@/lib/state';
import { serverText } from '@/lib/strings';
import { useColors } from '@/lib/theme';

const istMonth = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7);
const shift = (m: string, by: number) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1 + by, 1)).toISOString().slice(0, 7);
};
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const time = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false }) : null);
const MAX_BACK = 12;

/**
 * My past jobs: By date (a month with the totals on top, jobs grouped by day) or By customer (one customer's last
 * 12 months). Tap a job to see it read-only. Hidden behind a button on the Jobs tab; older servers answer 404.
 */
export default function JobHistoryScreen() {
  const c = useColors();
  const thisMonth = istMonth();
  const [mode, setMode] = useState<'date' | 'customer'>('date');
  const [month, setMonth] = useState(thisMonth);
  const [query, setQuery] = useState('');
  const [data, setData] = useState<JobHistory | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Job | null>(null);

  const load = useCallback(async (m: string, customer?: string) => {
    setLoading(true);
    try {
      const t = await getToken();
      if (!t) return;
      setData(await jobsApi.history(t, m, customer));
      setError(null);
    } catch (e) {
      setError(e instanceof NetworkError ? JS.historyOffline : e instanceof Error ? serverText(e.message) : JS.error);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (mode === 'date') void load(month);
    }, [load, month, mode]),
  );

  const search = () => {
    const q = query.trim();
    if (q.length >= 2) void load(month, q);
  };
  const switchMode = (m: 'date' | 'customer') => {
    setMode(m);
    setData(null);
    if (m === 'date') void load(month);
  };

  // Group by day, newest first (the server already sorts).
  const groups: { day: string; jobs: Job[] }[] = [];
  for (const j of data?.jobs ?? []) {
    const g = groups[groups.length - 1];
    if (g && g.day === j.day) g.jobs.push(j);
    else groups.push({ day: j.day, jobs: [j] });
  }
  const t = data?.totals;
  const canBack = month > shift(thisMonth, -MAX_BACK);
  const canNext = month < thisMonth;

  return (
    <ScrollView style={{ backgroundColor: c.background }} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
      <View style={[styles.seg, { backgroundColor: c.idleSoft }]}>
        {(
          [
            ['date', JS.byDate],
            ['customer', JS.byCustomer],
          ] as const
        ).map(([k, l]) => (
          <Pressable key={k} accessibilityRole="button" accessibilityState={{ selected: mode === k }} onPress={() => switchMode(k)} style={[styles.segBtn, mode === k && { backgroundColor: c.card }]}>
            <Text style={{ color: mode === k ? c.primary : c.muted, fontWeight: '700', fontSize: 15 }}>{l}</Text>
          </Pressable>
        ))}
      </View>

      {mode === 'date' ? (
        <View style={styles.head}>
          <Pressable accessibilityRole="button" accessibilityLabel="Previous month" disabled={!canBack} onPress={() => setMonth(shift(month, -1))} style={[styles.arrow, !canBack && { opacity: 0.3 }]}>
            <ChevronLeft color={c.text} size={22} />
          </Pressable>
          <Text style={[styles.title, { color: c.text }]}>{monthName(month)}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Next month" disabled={!canNext} onPress={() => setMonth(shift(month, 1))} style={[styles.arrow, !canNext && { opacity: 0.3 }]}>
            <ChevronRight color={c.text} size={22} />
          </Pressable>
        </View>
      ) : (
        <View style={[styles.searchBox, { borderColor: c.border, backgroundColor: c.input }]}>
          <Search color={c.muted} size={18} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={search}
            returnKeyType="search"
            placeholder={JS.customerSearch}
            placeholderTextColor={c.muted}
            style={{ flex: 1, color: c.text, fontSize: 16, minHeight: 44 }}
          />
          <Pressable accessibilityRole="button" onPress={search} style={[styles.go, { backgroundColor: c.primary }]}>
            <Text style={{ color: c.primaryText, fontWeight: '700' }}>{JS.find}</Text>
          </Pressable>
        </View>
      )}

      {error ? <Body muted>{error}</Body> : null}
      {loading ? <ActivityIndicator color={c.primary} /> : null}

      {t && (mode === 'date' || data?.customer) ? (
        <View style={styles.tiles}>
          {(
            [
              [String(t.done), JS.histDone, c.successSoft, c.successText],
              [t.onTimePct === null ? '—' : `${t.onTimePct}%`, JS.histOnTime, c.primarySoft, c.primary],
              [t.avgOnSiteMin === null ? '—' : `${t.avgOnSiteMin} min`, JS.histOnSite, c.idleSoft, c.text],
              [inr(t.collected), JS.histCollected, c.accentSoft, c.accentText],
            ] as const
          ).map(([v, l, bg, fg]) => (
            <View key={l} style={[styles.tile, { backgroundColor: bg }]}>
              <Text style={{ color: fg, fontSize: 17, fontWeight: '800' }}>{v}</Text>
              <Text style={{ color: fg, fontSize: 11, fontWeight: '600' }} numberOfLines={2}>
                {l}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {t && t.notDone > 0 ? <Body muted>{JS.histNotDone(t.notDone)}</Body> : null}

      {data && !loading && data.jobs.length === 0 && (mode === 'date' || data.customer) ? (
        <Card style={{ alignItems: 'center', paddingVertical: 24 }}>
          <Body muted>{mode === 'date' ? JS.histNoneMonth : JS.histNoneCustomer}</Body>
        </Card>
      ) : null}

      {groups.map((g) => (
        <View key={g.day} style={{ gap: 8 }}>
          <Text style={{ color: c.muted, fontWeight: '700', fontSize: 13, marginTop: 4 }}>{dayName(g.day)}</Text>
          {g.jobs.map((j) => (
            <Pressable key={j.id} accessibilityRole="button" onPress={() => setOpen(j)}>
              <Card style={{ gap: 4, borderLeftWidth: 4, borderLeftColor: j.typeColor || c.primary }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ flex: 1, color: c.text, fontSize: 16, fontWeight: '700' }} numberOfLines={1}>
                    {j.customerName || j.title}
                  </Text>
                  <Chip label={JS.status[j.status]} tone={statusTone(j.status)} dot />
                </View>
                <Text style={{ color: c.muted, fontSize: 13 }} numberOfLines={1}>
                  {[j.number, j.typeName, j.collected ? inr(j.collected) : null].filter(Boolean).join(' · ')}
                </Text>
                {j.closeReason && j.status !== 'COMPLETED' ? (
                  <Text style={{ color: c.danger, fontSize: 13 }} numberOfLines={2}>
                    {j.closeReason}
                  </Text>
                ) : null}
              </Card>
            </Pressable>
          ))}
        </View>
      ))}

      <PastJob job={open} onClose={() => setOpen(null)} />
    </ScrollView>
  );
}

/** One past job, read only: customer, timeline, notes, money, photos. */
function PastJob({ job, onClose }: { job: Job | null; onClose: () => void }) {
  const c = useColors();
  if (!job) return null;
  const steps = (
    [
      [JS.tlStarted, time(job.startedAt)],
      [JS.tlReached, time(job.arrivedAt)],
      [job.status === 'COMPLETED' ? JS.tlCompleted : JS.status[job.status], time(job.completedAt)],
    ] as const
  ).filter(([, v]) => v);
  const rows: [string, string][] = [];
  if (job.windowFrom !== null) rows.push([JS.tlBooked, windowText(job)]);
  if (job.onSiteMin) rows.push([JS.histOnSite, `${job.onSiteMin} min`]);
  if (job.travelKm) rows.push([JS.tlTravel, `${job.travelKm} km`]);
  if (job.collected) rows.push([JS.histCollected, `${inr(job.collected)}${job.collectMethod ? ` · ${job.collectMethod}` : ''}`]);
  if (job.photoCount) rows.push([JS.tlPhotos, String(job.photoCount)]);
  if (job.hasSignature) rows.push([JS.tlSignature, '✓']);
  if (job.rating) rows.push([JS.tlRating, '★'.repeat(job.rating)]);
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={[styles.sheet, { backgroundColor: c.card }]}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ color: c.text, fontSize: 19, fontWeight: '800' }}>{job.customerName || job.title}</Text>
            <Text style={{ color: c.muted }}>{[job.number, job.typeName, dayName(job.day)].join(' · ')}</Text>
            {job.address ? <Text style={{ color: c.muted }}>{job.address}</Text> : null}
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={10}>
            <X color={c.muted} size={24} />
          </Pressable>
        </View>
        <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 10, paddingTop: 12 }}>
          <Chip label={JS.status[job.status]} tone={statusTone(job.status)} dot />
          {steps.length ? (
            <View style={{ gap: 6 }}>
              {steps.map(([l, v]) => (
                <View key={l} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={[styles.dot, { backgroundColor: c.success }]} />
                  <Text style={{ color: c.text, flex: 1 }}>{l}</Text>
                  <Text style={{ color: c.text, fontWeight: '700' }}>{v}</Text>
                </View>
              ))}
            </View>
          ) : null}
          {rows.map(([k, v]) => (
            <View key={k} style={[styles.kv, { borderBottomColor: c.divider }]}>
              <Text style={{ color: c.muted }}>{k}</Text>
              <Text style={{ color: c.text, fontWeight: '700' }}>{v}</Text>
            </View>
          ))}
          {job.closeReason ? <Body>{job.closeReason}</Body> : null}
          {job.note ? <Body muted>{job.note}</Body> : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 12, paddingBottom: 40 },
  seg: { flexDirection: 'row', borderRadius: 12, padding: 4, gap: 4 },
  segBtn: { flex: 1, minHeight: 44, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  head: { flexDirection: 'row', alignItems: 'center' },
  arrow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700' },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingLeft: 12, padding: 4 },
  go: { borderRadius: 9, paddingHorizontal: 14, minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1, borderRadius: 12, padding: 10, gap: 3, minHeight: 64 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, paddingBottom: 30 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  kv: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 8, borderBottomWidth: 1 },
});
