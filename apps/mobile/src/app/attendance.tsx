import { useQuery } from '@tanstack/react-query';
import type { AttendanceDayDto, AttendanceLiveState, AttendanceRowDto, AttendanceStatus } from '@veetracer/shared';
import { router } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { CalendarCheckIcon, ChevronLeftIcon, ChevronRightIcon, InboxIcon, MegaphoneIcon } from 'lucide-react-native';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Platform, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { PickerSheet } from '@/components/PickerSheet';
import { DateField, fromYmd, SelectField, toYmd } from '@/components/pickers';
import { Button, Card, Chips, EmptyState, ErrorBanner, Pill, SearchInput, Text } from '@/components/ui';
import type { AttendanceRequestDto } from '@veetracer/shared';
import { addDays, dayKind, dayNotes, hours, HALF_DAY, LIVE, localToday, STATUS, time } from '@/features/attendance/attendance-format';
import { useAuth } from '@/features/auth/auth';
import { api, errorMessage } from '@/lib/api';
import { SPACE, useColors } from '@/lib/theme';

type Tab = 'day' | 'sheet' | 'person';
type Period = 'week' | 'month' | 'last' | 'custom';
type Sort = 'name' | 'in' | 'worked' | 'late';
/** "Show only" filters: each keeps the rows it matches (several = any of them). */
const SHOW: { key: string; label: string; test: (r: AttendanceRowDto) => boolean }[] = [
  { key: 'late', label: 'Late', test: (r) => r.lateMin > 0 },
  { key: 'early', label: 'Left early', test: (r) => r.earlyMin > 0 },
  { key: 'ot', label: 'Overtime', test: (r) => r.overtimeMin > 0 },
  { key: 'unexplained', label: 'Unexplained time', test: (r) => r.unexplainedMin > 0 },
  { key: 'noSelfie', label: 'No selfie', test: (r) => !!r.selfieMissing },
  { key: 'leave', label: 'On leave', test: (r) => !!r.leave },
  { key: 'wfh', label: 'Work from home', test: (r) => !!r.wfh },
  { key: 'holiday', label: 'Holiday', test: (r) => !!r.holiday },
  { key: 'tour', label: 'On duty / tour', test: (r) => !!r.tour || !!r.onDutyMin },
  { key: 'permission', label: 'Permission', test: (r) => !!r.permissionMin },
  { key: 'corrected', label: 'Corrected', test: (r) => r.corrected || !!r.correctedByRequest },
];
const SORTS: Record<Sort, (a: AttendanceRowDto, b: AttendanceRowDto) => number> = {
  name: (a, b) => a.name.localeCompare(b.name) || b.day.localeCompare(a.day),
  in: (a, b) => (a.firstIn ?? '9').localeCompare(b.firstIn ?? '9'),
  worked: (a, b) => b.workedMin - a.workedMin,
  late: (a, b) => b.lateMin - a.lateMin,
};
const ALL = 'ALL';
const HALF = 'HALF_DAY';

/** The filters kept on this phone between visits (not the day: that always opens on today). */
const FILTERS_KEY = 'vt.attendance.filters';
interface SavedFilters { tab?: Tab; period?: Period; custom?: { from: string; to: string }; branch?: string | null; shift?: string | null; site?: string | null; show?: string[]; sort?: Sort }

const rangeOf = (p: Period, today: string, custom: { from: string; to: string }): { from: string; to: string } => {
  if (p === 'custom') return custom;
  if (p === 'week') return { from: addDays(today, -6), to: today };
  if (p === 'month') return { from: `${today.slice(0, 8)}01`, to: today };
  const end = addDays(`${today.slice(0, 8)}01`, -1);
  return { from: `${end.slice(0, 8)}01`, to: end };
};

const openPerson = (r: AttendanceRowDto) => router.push({ pathname: '/attendance-person', params: { objectId: r.objectId, name: r.name } });
const open = (r: AttendanceRowDto) => router.push({ pathname: '/attendance-day', params: { objectId: r.objectId, day: r.day } });
const statusOf = (r: AttendanceRowDto) => (r.halfDay ? HALF : r.status);

function PersonCard({ r, withDay }: { r: AttendanceRowDto; withDay?: boolean }) {
  const { t } = useTranslation();
  const c = useColors();
  const s = dayKind(r) ?? (r.halfDay ? HALF_DAY : STATUS[r.status]);
  const flags = [
    r.lateMin > 0 && t('+{{n}} min', { n: r.lateMin }),
    r.earlyMin > 0 && t('Left {{n}} min early', { n: r.earlyMin }),
    r.overtimeMin > 0 && t('OT {{n}} min', { n: r.overtimeMin }),
    r.corrected && !r.correctedByRequest && t('Corrected'),
    ...dayNotes(r, t),
  ].filter(Boolean);
  return (
    <Card style={{ gap: 6 }} onPress={() => open(r)}>
      <View style={styles.row}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text weight="600" numberOfLines={1}>
            {withDay ? `${r.day} · ${r.name}` : r.name}
          </Text>
          {r.state && (
            <View style={styles.liveRow}>
              <View style={[styles.liveDot, { backgroundColor: LIVE[r.state].color }]} />
              <Text size="xs" weight="600" style={{ color: LIVE[r.state].color }}>
                {t(LIVE[r.state].label)}
              </Text>
            </View>
          )}
        </View>
        <Pill label={t(s.label)} color={s.color} />
        <ChevronRightIcon size={18} color={c.mutedForeground} />
      </View>
      <View style={styles.row}>
        <View style={styles.figure}>
          <Text size="xs" tone="muted">{t('First in')}</Text>
          <Text size="sm" weight="600">{time(r.firstIn)}</Text>
        </View>
        <View style={styles.figure}>
          <Text size="xs" tone="muted">{t('Last out')}</Text>
          <Text size="sm" weight="600">{r.firstIn && !r.lastOut ? t('On site') : time(r.lastOut)}</Text>
        </View>
        <View style={styles.figure}>
          <Text size="xs" tone="muted">{t('Worked')}</Text>
          <Text size="sm" weight="600">{hours(r.workedMin)}</Text>
        </View>
      </View>
      {r.unexplainedMin > 0 && (
        <Text size="xs" weight="600" style={{ color: '#e11d48' }}>
          {t('Unexplained')}: {hours(r.unexplainedMin)}
        </Text>
      )}
      {flags.length > 0 && (
        <Text size="xs" tone="muted">
          {flags.join(' · ')}
        </Text>
      )}
      <View style={styles.row}>
        <Text size="xs" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
          {[r.site, r.branch].filter(Boolean).join(' · ')}
        </Text>
        {r.selfieAt ? (
          <Text size="xs" tone="muted">{t('Selfie {{time}}', { time: time(r.selfieAt) })}</Text>
        ) : r.selfieMissing ? (
          <Text size="xs" weight="600" style={{ color: '#d97706' }}>{t('No selfie')}</Text>
        ) : null}
        {r.videoAt ? <Text size="xs" tone="muted">{t('Video')}</Text> : r.videoMissing ? <Text size="xs" weight="600" style={{ color: '#d97706' }}>{t('No video')}</Text> : null}
      </View>
    </Card>
  );
}

/** Staff attendance: one day's board, the timesheet and one person's insights (Employee); a person's day opens from any of them. Settings are on the web. */
export default function AttendanceScreen() {
  const { t } = useTranslation();
  const c = useColors();
  const today = localToday();
  const [tab, setTab] = useState<Tab>('day');
  const [day, setDay] = useState(today);
  const [period, setPeriod] = useState<Period>('month');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string>(ALL);
  const [live, setLive] = useState<AttendanceLiveState | null>(null);
  const [custom, setCustom] = useState({ from: addDays(today, -13), to: today });
  const [branch, setBranch] = useState<string | null>(null);
  const [shift, setShift] = useState<string | null>(null);
  const [site, setSite] = useState<string | null>(null);
  const [show, setShow] = useState<string[]>([]);
  const [sort, setSort] = useState<Sort>('name');
  const [sheet2, setSheet2] = useState<'branch' | 'shift' | 'site' | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [iosDay, setIosDay] = useState(false);
  const pickDay = () => {
    if (Platform.OS === 'android') DateTimePickerAndroid.open({ value: fromYmd(day), mode: 'date', maximumDate: fromYmd(today), onChange: (e, d) => e.type === 'set' && d && setDay(toYmd(d)) });
    else setIosDay((o) => !o);
  };
  const { can } = useAuth();
  // Remember the filters: read once, then save on every change (after the read, so it never overwrites them with defaults).
  const loaded = useRef(false);
  useEffect(() => {
    SecureStore.getItemAsync(FILTERS_KEY)
      .then((raw) => {
        const f = raw ? (JSON.parse(raw) as SavedFilters) : {};
        if (f.tab) setTab(f.tab);
        if (f.period) setPeriod(f.period);
        if (f.custom?.from && f.custom.to) setCustom(f.custom);
        if (f.branch !== undefined) setBranch(f.branch);
        if (f.shift !== undefined) setShift(f.shift);
        if (f.site !== undefined) setSite(f.site);
        if (Array.isArray(f.show)) setShow(f.show.filter((k) => SHOW.some((x) => x.key === k)));
        if (f.sort && f.sort in SORTS) setSort(f.sort);
      })
      .catch(() => undefined)
      .finally(() => {
        loaded.current = true;
      });
  }, []);
  useEffect(() => {
    if (!loaded.current) return;
    const f: SavedFilters = { tab, period, custom, branch, shift, site, show, sort };
    SecureStore.setItemAsync(FILTERS_KEY, JSON.stringify(f)).catch(() => undefined);
  }, [tab, period, custom, branch, shift, site, show, sort]);
  // Requests waiting for a decision (servers before v1.39 answer 404: the button just shows no count).
  const waiting = useQuery({
    queryKey: ['attendance-requests', 'PENDING'],
    queryFn: ({ signal }) => api.get<AttendanceRequestDto[]>('/attendance/requests', { status: 'PENDING' }, signal),
    refetchInterval: 60_000,
    retry: false,
  });
  const nWaiting = waiting.data?.length ?? 0;

  const board = useQuery({
    queryKey: ['attendance', tab === 'person' ? today : day],
    queryFn: ({ signal }) => api.get<AttendanceDayDto>('/attendance', { day: tab === 'person' ? today : day }, signal),
    // Employee lists today's staff (everyone attendance covers) to choose from.
    enabled: tab === 'day' || tab === 'person',
    refetchInterval: 60_000,
  });
  const range = rangeOf(period, today, custom);
  const sheet = useQuery({
    queryKey: ['attendance-sheet', range.from, range.to],
    queryFn: ({ signal }) => api.get<AttendanceRowDto[]>('/attendance/timesheet', range, signal),
    enabled: tab === 'sheet',
  });
  const active = tab === 'sheet' ? sheet : board;
  const rows = useMemo(() => (tab === 'sheet' ? (sheet.data ?? []) : board.data?.enabled ? board.data.rows : []), [tab, board.data, sheet.data]);
  const counts = useMemo(() => {
    const n: Record<string, number> = {};
    for (const r of rows) n[statusOf(r)] = (n[statusOf(r)] ?? 0) + 1;
    return n;
  }, [rows]);
  // Where people are right now (today only): counts per live state; a tile filters the list.
  const liveCounts = useMemo(() => {
    const n: Partial<Record<AttendanceLiveState, number>> = {};
    if (tab === 'day') for (const r of rows) if (r.state) n[r.state] = (n[r.state] ?? 0) + 1;
    return n;
  }, [rows, tab]);
  const hasLive = Object.keys(liveCounts).length > 0;
  // Choices for the Branch / Shift / Site pickers come from the rows themselves.
  const choices = useMemo(() => {
    const of = (f: (r: AttendanceRowDto) => string | null) => [...new Set(rows.map(f).filter((x): x is string => !!x))].sort().map((v) => ({ value: v, label: v }));
    return { branch: of((r) => r.branch), shift: of((r) => r.shift), site: of((r) => r.site) };
  }, [rows]);
  const tests = SHOW.filter((x) => show.includes(x.key));
  const nFilters = (branch ? 1 : 0) + (shift ? 1 : 0) + (site ? 1 : 0) + show.length;
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = rows.filter(
      (r) =>
        (tab === 'person' || status === ALL || statusOf(r) === status) &&
        (!live || tab !== 'day' || r.state === live) &&
        (!branch || r.branch === branch) &&
        (!shift || r.shift === shift) &&
        (!site || r.site === site) &&
        (tab === 'person' || !tests.length || tests.some((x) => x.test(r))) &&
        (!s || [r.name, r.branch, r.site, r.shift].some((v) => v?.toLowerCase().includes(s))),
    );
    return tab === 'person' ? list : [...list].sort(SORTS[sort]);
  }, [rows, q, status, live, tab, branch, shift, site, tests, sort]);
  const clearFilters = () => {
    setBranch(null);
    setShift(null);
    setSite(null);
    setShow([]);
    setStatus(ALL);
    setLive(null);
    setQ('');
  };
  const off = tab === 'day' && board.data && !board.data.enabled;

  const options = [
    { value: ALL, label: t('All'), count: rows.length },
    ...(Object.keys(STATUS) as AttendanceStatus[]).filter((s) => counts[s]).map((s) => ({ value: s as string, label: t(STATUS[s].label), color: STATUS[s].color, count: counts[s] })),
    ...(counts[HALF] ? [{ value: HALF, label: t(HALF_DAY.label), color: HALF_DAY.color, count: counts[HALF] }] : []),
  ];

  return (
    <FlatList
      data={shown}
      keyExtractor={(r) => `${r.day}:${r.objectId}`}
      contentContainerStyle={{ padding: SPACE.lg, gap: SPACE.sm, flexGrow: 1 }}
      refreshControl={<RefreshControl refreshing={active.isRefetching} onRefresh={() => void active.refetch()} />}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View style={{ gap: SPACE.sm, marginBottom: SPACE.xs }}>
          {can('attendance') && !waiting.isError && (
            <View style={styles.row}>
              <Button
                title={nWaiting ? t('Requests: {{n}} waiting', { n: nWaiting }) : t('Requests and holidays')}
                icon={InboxIcon}
                variant={nWaiting ? 'primary' : 'outline'}
                onPress={() => router.push('/attendance-requests')}
                style={{ flex: 1 }}
              />
              <Button title={t('Notices')} icon={MegaphoneIcon} variant="outline" onPress={() => router.push('/staff-notices')} />
            </View>
          )}
          {tab === 'day' && board.data?.holiday ? (
            <Text size="sm" weight="600" style={{ color: '#db2777' }}>
              {t('Holiday: {{name}}', { name: board.data.holiday })}
            </Text>
          ) : null}
          {tab === 'day' && (board.data?.onLeave || board.data?.wfh) ? (
            <Text size="xs" tone="muted">
              {[board.data.onLeave ? t('On leave: {{n}}', { n: board.data.onLeave }) : null, board.data.wfh ? t('Work from home: {{n}}', { n: board.data.wfh }) : null].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
          <Chips
            value={tab}
            onChange={(v) => {
              setTab(v);
              setStatus(ALL);
            }}
            options={[
              { value: 'day', label: t('Day') },
              { value: 'sheet', label: t('Timesheet') },
              { value: 'person', label: t('Employee') },
            ]}
          />
          {tab === 'day' ? (
            <View style={[styles.dateBar, { borderColor: c.border, backgroundColor: c.card }]}>
              <Pressable accessibilityRole="button" accessibilityLabel={t('Previous day')} hitSlop={8} onPress={() => setDay(addDays(day, -1))} style={styles.dateBtn}>
                <ChevronLeftIcon size={22} color={c.foreground} />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={t('Choose a date')} onPress={pickDay} style={styles.dateBtn}>
                <Text weight="600" style={{ textDecorationLine: 'underline' }}>
                  {day === today ? t('Today') : fromYmd(day).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
                </Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={t('Next day')} hitSlop={8} disabled={day >= today} onPress={() => setDay(addDays(day, 1))} style={[styles.dateBtn, { opacity: day >= today ? 0.3 : 1 }]}>
                <ChevronRightIcon size={22} color={c.foreground} />
              </Pressable>
            </View>
          ) : tab === 'person' ? (
            <Text size="sm" tone="muted">
              {t('Choose a staff member to see their attendance %, check-in times, hours and patterns.')}
            </Text>
          ) : (
            <Chips
              value={period}
              onChange={setPeriod}
              options={[
                { value: 'week', label: t('Last 7 days') },
                { value: 'month', label: t('This month') },
                { value: 'last', label: t('Last month') },
                { value: 'custom', label: t('Custom') },
              ]}
            />
          )}
          {tab === 'day' && iosDay && Platform.OS === 'ios' && (
            <DateTimePicker value={fromYmd(day)} mode="date" display="inline" maximumDate={fromYmd(today)} onChange={(_, d) => d && setDay(toYmd(d))} />
          )}
          {tab === 'sheet' && period === 'custom' && (
            <View style={styles.row}>
              <DateField label={t('From')} value={custom.from} maximumDate={fromYmd(today)} onChange={(from) => setCustom((c0) => ({ from, to: c0.to < from ? from : c0.to > addDays(from, 61) ? addDays(from, 61) : c0.to }))} />
              <DateField label={t('To')} value={custom.to} maximumDate={fromYmd(today)} onChange={(to) => setCustom((c0) => ({ to, from: c0.from > to ? to : c0.from < addDays(to, -61) ? addDays(to, -61) : c0.from }))} />
            </View>
          )}
          {tab === 'day' && hasLive && (
            <View style={{ gap: 6 }}>
              <Text size="xs" tone="muted" weight="700" style={{ textTransform: 'uppercase', letterSpacing: 0.8 }}>
                {t('Right now')}
              </Text>
              <View style={styles.liveTiles}>
                {(Object.keys(LIVE) as AttendanceLiveState[]).map((k) => {
                  const on = live === k;
                  return (
                    <Pressable
                      key={k}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={`${t(LIVE[k].label)}: ${liveCounts[k] ?? 0}`}
                      onPress={() => setLive(on ? null : k)}
                      style={[styles.liveTile, { borderColor: on ? LIVE[k].color : c.border, backgroundColor: on ? `${LIVE[k].color}1f` : c.card }]}
                    >
                      <View style={styles.liveRow}>
                        <View style={[styles.liveDot, { backgroundColor: LIVE[k].color }]} />
                        <Text size="xs" tone="muted" weight="600" numberOfLines={1}>
                          {t(LIVE[k].label)}
                        </Text>
                      </View>
                      <Text size="xl" weight="700">
                        {liveCounts[k] ?? 0}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}
          {rows.length > 0 && <SearchInput value={q} onChangeText={setQ} placeholder={t('Search name, branch, site or shift')} accessibilityLabel={t('Search staff')} />}
          {rows.length > 0 && tab !== 'person' && (
            <View style={styles.row}>
              <Button
                title={nFilters ? t('Filters ({{n}})', { n: nFilters }) : t('More filters')}
                variant={nFilters ? 'primary' : 'outline'}
                onPress={() => setMoreOpen((o) => !o)}
                style={{ flex: 1 }}
              />
              {(nFilters > 0 || status !== ALL || live || q) && <Button title={t('Clear all')} variant="ghost" onPress={clearFilters} />}
            </View>
          )}
          {moreOpen && rows.length > 0 && tab !== 'person' && (
            <View style={[styles.panel, { borderColor: c.border, backgroundColor: c.card }]}>
              <View style={styles.row}>
                {choices.branch.length > 1 && <SelectField label={t('Branch')} value={branch ?? t('All')} onPress={() => setSheet2('branch')} />}
                {choices.shift.length > 1 && <SelectField label={t('Shift')} value={shift ?? t('All')} onPress={() => setSheet2('shift')} />}
              </View>
              {choices.site.length > 1 && <SelectField label={t('Work site')} value={site ?? t('All')} onPress={() => setSheet2('site')} style={{ flex: 0 }} />}
              <Text size="sm" weight="500">
                {t('Show only')}
              </Text>
              <View style={styles.wrap}>
                {SHOW.map((x) => {
                  const on = show.includes(x.key);
                  const n = rows.filter(x.test).length;
                  return (
                    <Pressable
                      key={x.key}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                      onPress={() => setShow((s0) => (on ? s0.filter((k) => k !== x.key) : [...s0, x.key]))}
                      style={[styles.toggle, { borderColor: on ? c.primary : c.border, backgroundColor: on ? `${c.primary}1f` : 'transparent', opacity: n || on ? 1 : 0.45 }]}
                    >
                      <Text size="xs" weight="600" style={{ color: on ? c.primary : c.foreground }}>
                        {t(x.label)} · {n}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text size="sm" weight="500">
                {t('Sort by')}
              </Text>
              <Chips
                value={sort}
                onChange={setSort}
                options={[
                  { value: 'name', label: t('Name') },
                  { value: 'in', label: t('First in') },
                  { value: 'worked', label: t('Hours worked') },
                  { value: 'late', label: t('Most late') },
                ]}
              />
            </View>
          )}
          {nFilters > 0 && (
            <Text size="xs" tone="muted">
              {t('Showing {{n}} of {{of}}', { n: shown.length, of: rows.length })}
            </Text>
          )}
          <PickerSheet
            open={sheet2 !== null}
            title={sheet2 === 'branch' ? t('Branch') : sheet2 === 'shift' ? t('Shift') : t('Work site')}
            allLabel={t('All')}
            options={sheet2 ? choices[sheet2] : []}
            value={sheet2 === 'branch' ? branch : sheet2 === 'shift' ? shift : site}
            onChange={(v) => (sheet2 === 'branch' ? setBranch(v) : sheet2 === 'shift' ? setShift(v) : setSite(v))}
            onClose={() => setSheet2(null)}
          />
          {rows.length > 0 && tab !== 'person' && <Chips value={status} onChange={setStatus} options={options} />}
          {active.isError && <ErrorBanner message={errorMessage(active.error)} onRetry={() => void active.refetch()} />}
          {tab === 'sheet' && rows.length > 0 && (
            <Text size="xs" tone="muted">
              {t('Download Excel or PDF from Reports → Staff attendance.')}
            </Text>
          )}
        </View>
      }
      renderItem={({ item }) =>
        tab === 'person' ? (
          <Card onPress={() => openPerson(item)}>
            <View style={styles.row}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text weight="600" numberOfLines={1}>
                  {item.name}
                </Text>
                <Text size="xs" tone="muted" numberOfLines={1}>
                  {[item.branch, item.shift === 'Default' ? t('Default shift') : item.shift].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <Text size="xs" weight="600" style={{ color: c.primary }}>
                {t('Insights')}
              </Text>
              <ChevronRightIcon size={18} color={c.mutedForeground} />
            </View>
          </Card>
        ) : (
          <PersonCard r={item} withDay={tab === 'sheet'} />
        )
      }
      ListEmptyComponent={
        active.isPending ? (
          <ActivityIndicator style={{ margin: SPACE.xl }} />
        ) : (
          <EmptyState
            icon={CalendarCheckIcon}
            title={off ? t('Attendance is off') : rows.length ? t('No results') : t('No staff to show')}
            description={off ? t('Turn it on in the web app: Staff attendance → Settings.') : rows.length ? undefined : t('People tracked by phone or ID card appear here.')}
          />
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  figure: { flex: 1 },
  liveRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveDot: { width: 8, height: 8, borderRadius: 4 },
  liveTiles: { flexDirection: 'row', gap: SPACE.sm },
  liveTile: { flex: 1, borderWidth: 1, borderRadius: 12, padding: SPACE.md, gap: 4 },
  dateBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderRadius: 12, paddingVertical: 4 },
  dateBtn: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  panel: { borderWidth: 1, borderRadius: 12, padding: SPACE.md, gap: SPACE.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  toggle: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
});
