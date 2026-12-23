import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useQuery } from '@tanstack/react-query';
import type { AttendanceDayDto, AttendanceRequestDto, AttendanceRowDto, AttendanceStatus } from '@veetracer/shared';
import * as SecureStore from 'expo-secure-store';
import { router, Stack } from 'expo-router';
import { CalendarCheckIcon, CalendarIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, MegaphoneIcon, SlidersHorizontalIcon, XIcon } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PickerSheet } from '@/components/PickerSheet';
import { DateField, fromYmd, SelectField, toYmd } from '@/components/pickers';
import { Button, Chips, EmptyState, ErrorBanner, SearchInput, Text } from '@/components/ui';
import { addDays, dayKind, HALF_DAY, hours, LIVE, localToday, STATUS, time } from '@/features/attendance/attendance-format';
import { useAuth } from '@/features/auth/auth';
import { api, errorMessage } from '@/lib/api';
import { SPACE, useColors } from '@/lib/theme';
import { PersonInsights } from './attendance-person';

/*
 * Staff attendance (redesign, VeeTrax 0.9.5): a fixed top (tabs, date or period, tiles, search + Filters) over
 *  - Day: one compact row per person;
 *  - Timesheet: one card per person for the period (a strip with a square per day + counts), not one card per day;
 *  - Employee: one person's insights inline, with a person picker.
 * Filters live in a bottom sheet; the active ones show as one line that clears them. Filters are remembered on the phone.
 */
type Tab = 'day' | 'sheet' | 'person';
type Period = 'week' | 'month' | 'last' | 'custom';
type Sort = 'name' | 'in' | 'worked' | 'late' | 'absent';
type Tile = 'present' | 'late' | 'notIn' | 'leave' | 'wfh';
const ALL = 'ALL';
const HALF = 'HALF_DAY';
/** The server returns at most 62 days for all staff at once. */
const SHEET_MAX_DAYS = 62;

/** "Show only" filters: each keeps what it matches (several = any of them). On the timesheet a person matches if any of their days does. */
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
const TILES: { key: Tile; label: string; color: string; test: (r: AttendanceRowDto) => boolean }[] = [
  { key: 'present', label: 'Present', color: '#16a34a', test: (r) => r.status === 'PRESENT' || (r.halfDay && r.status !== 'ABSENT') },
  { key: 'late', label: 'Late', color: '#d97706', test: (r) => r.status === 'LATE' },
  { key: 'notIn', label: 'Not in', color: '#ea580c', test: (r) => r.status === 'NOT_ARRIVED' || r.status === 'ABSENT' },
  { key: 'leave', label: 'Leave', color: '#2563eb', test: (r) => !!r.leave && !r.leave.half },
  { key: 'wfh', label: 'WFH', color: '#7c3aed', test: (r) => !!r.wfh },
];
const statusOf = (r: AttendanceRowDto) => (r.halfDay ? HALF : r.status);
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
/** The day's colour (strip squares, pills): leave / holiday / tour first, then work from home, half day, status. Offs are light grey. */
const colourOf = (r: AttendanceRowDto) => {
  const k = dayKind(r);
  if (k) return k.color;
  if (r.wfh) return '#7c3aed';
  if (r.halfDay) return HALF_DAY.color;
  if (r.status === 'DAY_OFF' || r.status === 'UPCOMING') return '#cbd5e1';
  return STATUS[r.status].color;
};
const pillOf = (r: AttendanceRowDto) => dayKind(r) ?? (r.wfh && r.status !== 'ABSENT' ? { label: 'WFH', color: '#7c3aed' } : r.halfDay ? HALF_DAY : STATUS[r.status]);
const rangeOf = (p: Period, today: string, custom: { from: string; to: string }): { from: string; to: string } => {
  if (p === 'custom') return custom;
  if (p === 'week') return { from: addDays(today, -6), to: today };
  if (p === 'month') return { from: `${today.slice(0, 8)}01`, to: today };
  const end = addDays(`${today.slice(0, 8)}01`, -1);
  return { from: `${end.slice(0, 8)}01`, to: end };
};
const shortDay = (day: string) => fromYmd(day).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** One person over the timesheet period. */
interface PersonSheet {
  objectId: string;
  name: string;
  branch: string | null;
  shift: string;
  rows: AttendanceRowDto[];
  present: number;
  late: number;
  absent: number;
  leave: number;
  wfh: number;
  off: number;
  workedMin: number;
  lateMin: number;
}
function sheetOf(rows: AttendanceRowDto[]): PersonSheet[] {
  const by = new Map<string, PersonSheet>();
  for (const r of rows) {
    let p = by.get(r.objectId);
    if (!p) {
      p = { objectId: r.objectId, name: r.name, branch: r.branch, shift: r.shift, rows: [], present: 0, late: 0, absent: 0, leave: 0, wfh: 0, off: 0, workedMin: 0, lateMin: 0 };
      by.set(r.objectId, p);
    }
    p.rows.push(r);
    p.workedMin += r.workedMin;
    p.lateMin += r.lateMin;
    if (r.leave && !r.leave.half) p.leave += 1;
    else if (r.status === 'PRESENT' || r.status === 'LATE') p.present += r.halfDay ? 0.5 : 1;
    else if (r.status === 'ABSENT') p.absent += r.halfDay ? 0.5 : 1;
    else if (r.status === 'DAY_OFF') p.off += 1;
    if (r.halfDay && r.status !== 'ABSENT') p.absent += 0.5;
    if (r.status === 'LATE') p.late += 1;
    if (r.wfh) p.wfh += 1;
  }
  for (const p of by.values()) p.rows.sort((a, b) => a.day.localeCompare(b.day));
  return [...by.values()];
}

/** Saved on this phone between visits (not the day: the Day tab always opens on today). */
const FILTERS_KEY = 'vt.attendance.filters';
interface SavedFilters {
  tab?: Tab;
  period?: Period;
  custom?: { from: string; to: string };
  branch?: string | null;
  shift?: string | null;
  site?: string | null;
  show?: string[];
  sort?: Sort;
  sheetSort?: Sort;
  person?: string | null;
}

function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  const c = useColors();
  return (
    <View style={[styles.segment, { backgroundColor: c.muted }]}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => onChange(o.value)} style={[styles.segmentBtn, on && { backgroundColor: c.card, elevation: 1 }]}>
            <Text size="sm" weight={on ? '700' : '500'} style={{ color: on ? c.foreground : c.mutedForeground }}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Toggle({ label, on, dim, onPress }: { label: string; on: boolean; dim?: boolean; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={[styles.toggle, { borderColor: on ? c.primary : c.border, backgroundColor: on ? c.primary : 'transparent', opacity: dim && !on ? 0.45 : 1 }]}
    >
      <Text size="sm" weight={on ? '600' : '400'} style={{ color: on ? c.primaryForeground : c.foreground }}>
        {label}
      </Text>
    </Pressable>
  );
}

function Avatar({ name }: { name: string }) {
  const c = useColors();
  return (
    <View style={[styles.avatar, { backgroundColor: `${c.primary}1f` }]}>
      <Text size="xs" weight="700" style={{ color: c.primary }}>
        {initials(name)}
      </Text>
    </View>
  );
}

function DayRow({ r }: { r: AttendanceRowDto }) {
  const { t } = useTranslation();
  const c = useColors();
  const p = pillOf(r);
  const where = r.leave && !r.leave.half ? r.leave.name : r.holiday && r.status === 'DAY_OFF' ? r.holiday : r.tour ? t('On tour') : r.wfh ? t('From home') : r.state ? t(LIVE[r.state].label) : null;
  const right = r.firstIn ? `${t('In')} ${time(r.firstIn)} · ${hours(r.workedMin)}` : r.status === 'ABSENT' || r.status === 'NOT_ARRIVED' ? t('No check-in') : '';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/attendance-day', params: { objectId: r.objectId, day: r.day } })}
      style={({ pressed }) => [styles.dayRow, { backgroundColor: pressed ? c.muted : c.card, borderColor: c.border }]}
    >
      <Avatar name={r.name} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text weight="600" numberOfLines={1}>
          {r.name}
        </Text>
        <Text size="xs" tone="muted" numberOfLines={1}>
          {[r.branch, where, r.lateMin > 0 ? t('+{{n}} min late', { n: r.lateMin }) : null].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 3 }}>
        <View style={[styles.pill, { backgroundColor: `${p.color}22` }]}>
          <Text size="xs" weight="700" style={{ color: p.color }}>
            {t(p.label)}
          </Text>
        </View>
        {right ? (
          <Text size="xs" tone="muted">
            {right}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

function PersonCard({ p, range }: { p: PersonSheet; range: { from: string; to: string } }) {
  const { t } = useTranslation();
  const c = useColors();
  const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/attendance-person', params: { objectId: p.objectId, name: p.name, from: range.from, to: range.to } })}
      style={({ pressed }) => [styles.personCard, { backgroundColor: pressed ? c.muted : c.card, borderColor: c.border }]}
    >
      <View style={styles.row}>
        <Avatar name={p.name} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text weight="600" numberOfLines={1}>
            {p.name}
          </Text>
          <Text size="xs" tone="muted" numberOfLines={1}>
            {[p.branch, p.shift === 'Default' ? t('Default shift') : p.shift].filter(Boolean).join(' · ')}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text weight="700">{hours(p.workedMin)}</Text>
          <Text size="xs" tone="muted">
            {t('worked')}
          </Text>
        </View>
        <ChevronRightIcon size={18} color={c.mutedForeground} />
      </View>
      <View style={styles.strip} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {p.rows.map((r) => (
          <View key={r.day} style={[styles.square, { backgroundColor: colourOf(r) }]} />
        ))}
      </View>
      <Text size="xs">
        <Text size="xs" weight="700" style={{ color: '#16a34a' }}>
          {n(p.present)}
        </Text>{' '}
        {t('present')} ·{' '}
        <Text size="xs" weight="700" style={{ color: '#d97706' }}>
          {p.late}
        </Text>{' '}
        {t('late')} ·{' '}
        <Text size="xs" weight="700" style={{ color: '#e11d48' }}>
          {n(p.absent)}
        </Text>{' '}
        {t('absent')}
        {p.leave ? ` · ${t('{{n}} leave', { n: p.leave })}` : ''}
        {p.wfh ? ` · ${t('{{n}} WFH', { n: p.wfh })}` : ''}
        {p.off ? ` · ${t('{{n}} off', { n: p.off })}` : ''}
      </Text>
    </Pressable>
  );
}

export default function AttendanceScreen() {
  const { t } = useTranslation();
  const c = useColors();
  const { can } = useAuth();
  const today = localToday();
  const [tab, setTab] = useState<Tab>('day');
  const [day, setDay] = useState(today);
  const [period, setPeriod] = useState<Period>('month');
  const [custom, setCustom] = useState({ from: addDays(today, -13), to: today });
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string>(ALL);
  const [tile, setTile] = useState<Tile | null>(null);
  const [branch, setBranch] = useState<string | null>(null);
  const [shift, setShift] = useState<string | null>(null);
  const [site, setSite] = useState<string | null>(null);
  const [show, setShow] = useState<string[]>([]);
  const [sort, setSort] = useState<Sort>('name');
  const [sheetSort, setSheetSort] = useState<Sort>('name');
  const [person, setPerson] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [pick, setPick] = useState<'branch' | 'shift' | 'site' | 'person' | null>(null);
  const [iosDay, setIosDay] = useState(false);

  // Remember the filters: read once, then save on every change (only after the read, so defaults never overwrite them).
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
        if (f.sort) setSort(f.sort);
        if (f.sheetSort) setSheetSort(f.sheetSort);
        if (f.person !== undefined) setPerson(f.person);
      })
      .catch(() => undefined)
      .finally(() => {
        loaded.current = true;
      });
  }, []);
  useEffect(() => {
    if (!loaded.current) return;
    const f: SavedFilters = { tab, period, custom, branch, shift, site, show, sort, sheetSort, person };
    SecureStore.setItemAsync(FILTERS_KEY, JSON.stringify(f)).catch(() => undefined);
  }, [tab, period, custom, branch, shift, site, show, sort, sheetSort, person]);

  // Requests waiting (servers before v1.39 answer 404: the header badge just doesn't show).
  const waiting = useQuery({
    queryKey: ['attendance-requests', 'PENDING'],
    queryFn: ({ signal }) => api.get<AttendanceRequestDto[]>('/attendance/requests', { status: 'PENDING' }, signal),
    refetchInterval: 60_000,
    retry: false,
  });
  const nWaiting = waiting.data?.length ?? 0;

  const board = useQuery({
    queryKey: ['attendance', tab === 'day' ? day : today],
    queryFn: ({ signal }) => api.get<AttendanceDayDto>('/attendance', { day: tab === 'day' ? day : today }, signal),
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
  const off = board.data && !board.data.enabled;
  const people = useMemo(
    () => [...new Map((board.data?.rows ?? []).map((r) => [r.objectId, r])).values()].sort((a, b) => a.name.localeCompare(b.name)),
    [board.data],
  );

  const choices = useMemo(() => {
    const of = (f: (r: AttendanceRowDto) => string | null) => [...new Set(rows.map(f).filter((x): x is string => !!x))].sort().map((v) => ({ value: v, label: v }));
    return { branch: of((r) => r.branch), shift: of((r) => r.shift), site: of((r) => r.site) };
  }, [rows]);
  const tests = useMemo(() => SHOW.filter((x) => show.includes(x.key)), [show]);
  const placeOk = (r: AttendanceRowDto) => (!branch || r.branch === branch) && (!shift || r.shift === shift) && (!site || r.site === site);
  const statusOk = (r: AttendanceRowDto) => status === ALL || statusOf(r) === status;
  const showOk = (r: AttendanceRowDto) => !tests.length || tests.some((x) => x.test(r));
  const textOk = (r: AttendanceRowDto) => {
    const s = q.trim().toLowerCase();
    return !s || [r.name, r.branch, r.site, r.shift].some((v) => v?.toLowerCase().includes(s));
  };

  // Day: rows. Tiles count the place-filtered day; a tile is one more filter.
  const placed = useMemo(() => rows.filter(placeOk), [rows, branch, shift, site]); // eslint-disable-line react-hooks/exhaustive-deps
  const dayRows = useMemo(() => {
    const tl = TILES.find((x) => x.key === tile);
    const list = placed.filter((r) => statusOk(r) && showOk(r) && textOk(r) && (!tl || tl.test(r)));
    const by: Record<string, (a: AttendanceRowDto, b: AttendanceRowDto) => number> = {
      name: (a, b) => a.name.localeCompare(b.name),
      in: (a, b) => (a.firstIn ?? '9').localeCompare(b.firstIn ?? '9'),
      worked: (a, b) => b.workedMin - a.workedMin,
      late: (a, b) => b.lateMin - a.lateMin,
    };
    return list.sort(by[sort] ?? by.name);
  }, [placed, status, tests, q, tile, sort]); // eslint-disable-line react-hooks/exhaustive-deps

  // Timesheet: a person shows when any of their days matches; their card always counts all their days.
  const allPeople = useMemo(() => sheetOf(placed), [placed]);
  const sheetPeople = useMemo(() => {
    const list = allPeople.filter((p) => p.rows.some((r) => statusOk(r) && showOk(r)) && textOk(p.rows[0]));
    const by: Record<string, (a: PersonSheet, b: PersonSheet) => number> = {
      name: (a, b) => a.name.localeCompare(b.name),
      absent: (a, b) => b.absent - a.absent || a.name.localeCompare(b.name),
      late: (a, b) => b.late - a.late || b.lateMin - a.lateMin,
      worked: (a, b) => b.workedMin - a.workedMin,
    };
    return list.sort(by[sheetSort] ?? by.name);
  }, [allPeople, status, tests, q, sheetSort]); // eslint-disable-line react-hooks/exhaustive-deps
  const totals = useMemo(() => {
    let present = 0;
    let due = 0;
    let late = 0;
    let absent = 0;
    let worked = 0;
    for (const p of sheetPeople) {
      present += p.present;
      absent += p.absent;
      late += p.late;
      worked += p.workedMin;
      due += p.present + p.absent;
    }
    return { pct: due ? Math.round((present / due) * 100) : null, late, absent, worked };
  }, [sheetPeople]);

  const nFilters = (branch ? 1 : 0) + (shift ? 1 : 0) + (site ? 1 : 0) + show.length + (status !== ALL ? 1 : 0);
  const clearFilters = () => {
    setBranch(null);
    setShift(null);
    setSite(null);
    setShow([]);
    setStatus(ALL);
    setTile(null);
    setQ('');
  };
  const activeLine = [
    branch,
    shift,
    site,
    status !== ALL && t(status === HALF ? HALF_DAY.label : STATUS[status as AttendanceStatus].label),
    ...tests.map((x) => t(x.label)),
    tile && t(TILES.find((x) => x.key === tile)!.label),
  ].filter(Boolean) as string[];
  const shownCount = tab === 'sheet' ? sheetPeople.length : dayRows.length;
  const totalCount = tab === 'sheet' ? allPeople.length : rows.length;

  const pickDay = () => {
    if (Platform.OS === 'android') DateTimePickerAndroid.open({ value: fromYmd(day), mode: 'date', maximumDate: fromYmd(today), onChange: (e, d) => e.type === 'set' && d && setDay(toYmd(d)) });
    else setIosDay((o) => !o);
  };
  const periodLabel = { week: t('Last 7 days'), month: t('This month'), last: t('Last month'), custom: t('Custom') }[period];
  const statusOptions = useMemo(() => {
    const n: Record<string, number> = {};
    for (const r of placed) n[statusOf(r)] = (n[statusOf(r)] ?? 0) + 1;
    return [
      ...(Object.keys(STATUS) as AttendanceStatus[]).filter((s) => n[s]).map((s) => ({ value: s as string, label: `${t(STATUS[s].label)} ${n[s]}` })),
      ...(n[HALF] ? [{ value: HALF, label: `${t(HALF_DAY.label)} ${n[HALF]}` }] : []),
    ];
  }, [placed, t]);
  const daySorts: { value: Sort; label: string }[] = [
    { value: 'name', label: t('Name') },
    { value: 'in', label: t('First in') },
    { value: 'worked', label: t('Hours worked') },
    { value: 'late', label: t('Most late') },
  ];
  const sheetSorts: { value: Sort; label: string }[] = [
    { value: 'name', label: t('Name') },
    { value: 'absent', label: t('Most absent') },
    { value: 'late', label: t('Most late') },
    { value: 'worked', label: t('Hours worked') },
  ];
  const chosen = people.find((p) => p.objectId === person) ?? null;

  const header = (
    <Stack.Screen
      options={{
        headerRight: () =>
          can('attendance') && !waiting.isError ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('Staff requests')} onPress={() => router.push('/attendance-requests')} hitSlop={8} style={[styles.badge, { backgroundColor: nWaiting ? '#d97706' : 'transparent', borderColor: nWaiting ? '#d97706' : '#ffffff66' }]}>
              <Text size="xs" weight="700" style={{ color: '#fff' }}>
                {nWaiting ? t('{{n}} requests', { n: nWaiting }) : t('Requests')}
              </Text>
            </Pressable>
          ) : null,
      }}
    />
  );

  const top = (
    <View style={[styles.top, { backgroundColor: c.card, borderColor: c.border }]}>
      <Segmented<Tab>
        value={tab}
        onChange={(v) => {
          setTab(v);
          setTile(null);
        }}
        options={[
          { value: 'day', label: t('Day') },
          { value: 'sheet', label: t('Timesheet') },
          { value: 'person', label: t('Employee') },
        ]}
      />
      {tab === 'day' && (
        <>
          <View style={styles.row}>
            <Pressable accessibilityRole="button" accessibilityLabel={t('Previous day')} onPress={() => setDay(addDays(day, -1))} style={[styles.iconBtn, { borderColor: c.border }]}>
              <ChevronLeftIcon size={20} color={c.foreground} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={t('Choose a date')} onPress={pickDay} style={[styles.dateBtn, { borderColor: c.border }]}>
              <CalendarIcon size={16} color={c.primary} />
              <Text weight="600">{`${day === today ? `${t('Today')} · ` : ''}${fromYmd(day).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}`}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={t('Next day')} disabled={day >= today} onPress={() => setDay(addDays(day, 1))} style={[styles.iconBtn, { borderColor: c.border, opacity: day >= today ? 0.3 : 1 }]}>
              <ChevronRightIcon size={20} color={c.foreground} />
            </Pressable>
          </View>
          {iosDay && Platform.OS === 'ios' && <DateTimePicker value={fromYmd(day)} mode="date" display="inline" maximumDate={fromYmd(today)} onChange={(_, d) => d && setDay(toYmd(d))} />}
          {board.data?.holiday ? (
            <Text size="sm" weight="600" style={{ color: '#db2777' }}>
              {t('Holiday: {{name}}', { name: board.data.holiday })}
            </Text>
          ) : null}
          {placed.length > 0 && (
            <View style={styles.tiles}>
              {TILES.map((x) => {
                const n = placed.filter(x.test).length;
                const on = tile === x.key;
                return (
                  <Pressable
                    key={x.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={`${t(x.label)}: ${n}`}
                    onPress={() => setTile(on ? null : x.key)}
                    style={[styles.tile, { borderColor: on ? x.color : c.border, backgroundColor: on ? `${x.color}1a` : c.card }]}
                  >
                    <Text size="lg" weight="700" style={{ color: x.color }}>
                      {n}
                    </Text>
                    <Text size="xs" tone="muted" numberOfLines={1}>
                      {t(x.label)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </>
      )}
      {tab === 'sheet' && (
        <>
          <Pressable accessibilityRole="button" onPress={() => setFiltersOpen(true)} style={[styles.dateBtn, { borderColor: c.border, justifyContent: 'flex-start', paddingHorizontal: 12 }]}>
            <CalendarIcon size={16} color={c.primary} />
            <Text weight="600" style={{ flex: 1 }} numberOfLines={1}>
              {`${periodLabel} · ${shortDay(range.from)} – ${shortDay(range.to)}`}
            </Text>
            <ChevronDownIcon size={18} color={c.mutedForeground} />
          </Pressable>
          {sheetPeople.length > 0 && (
            <View style={[styles.summary, { borderColor: c.border, backgroundColor: c.background }]}>
              {[
                [totals.pct === null ? '—' : `${totals.pct}%`, t('attendance'), c.foreground],
                [String(totals.late), t('late days'), '#d97706'],
                [Number.isInteger(totals.absent) ? String(totals.absent) : totals.absent.toFixed(1), t('absent days'), '#e11d48'],
                [hours(totals.worked), t('worked'), c.foreground],
              ].map(([v, l, col]) => (
                <View key={l} style={{ alignItems: 'center', flex: 1 }}>
                  <Text weight="700" style={{ color: col }} numberOfLines={1}>
                    {v}
                  </Text>
                  <Text size="xs" tone="muted" numberOfLines={1}>
                    {l}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </>
      )}
      {tab === 'person' && (
        <Pressable accessibilityRole="button" onPress={() => setPick('person')} style={[styles.dateBtn, { borderColor: chosen ? c.primary : c.border, justifyContent: 'flex-start', paddingHorizontal: 10, minHeight: 48 }]}>
          {chosen ? <Avatar name={chosen.name} /> : null}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text weight="600" numberOfLines={1}>
              {chosen ? chosen.name : t('Choose a staff member')}
            </Text>
            {chosen ? (
              <Text size="xs" tone="muted" numberOfLines={1}>
                {[chosen.branch, chosen.shift === 'Default' ? t('Default shift') : chosen.shift].filter(Boolean).join(' · ')}
              </Text>
            ) : null}
          </View>
          <Text size="sm" weight="600" style={{ color: c.primary }}>
            {chosen ? t('Change') : t('Choose')}
          </Text>
          <ChevronDownIcon size={18} color={c.primary} />
        </Pressable>
      )}
      {tab !== 'person' && totalCount > 0 && (
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <SearchInput value={q} onChangeText={setQ} placeholder={t('Name, branch, site or shift')} accessibilityLabel={t('Search staff')} />
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={t('Filters')} onPress={() => setFiltersOpen(true)} style={[styles.filterBtn, { borderColor: nFilters ? c.primary : c.border, backgroundColor: nFilters ? c.primary : c.card }]}>
            <SlidersHorizontalIcon size={16} color={nFilters ? c.primaryForeground : c.foreground} />
            <Text size="sm" weight="600" style={{ color: nFilters ? c.primaryForeground : c.foreground }}>
              {nFilters ? t('Filters · {{n}}', { n: nFilters }) : t('Filters')}
            </Text>
          </Pressable>
        </View>
      )}
      {tab !== 'person' && (activeLine.length > 0 || q.trim()) && (
        <Pressable accessibilityRole="button" accessibilityLabel={t('Clear all')} onPress={clearFilters} style={styles.row}>
          <Text size="xs" tone="muted" style={{ flex: 1 }} numberOfLines={2}>
            {[...activeLine, t('{{n}} of {{of}}', { n: shownCount, of: totalCount })].join(' · ')}
          </Text>
          <XIcon size={14} color={c.mutedForeground} />
          <Text size="xs" weight="600" style={{ color: c.primary }}>
            {t('Clear')}
          </Text>
        </Pressable>
      )}
      {active.isError && tab !== 'person' && <ErrorBanner message={errorMessage(active.error)} onRetry={() => void active.refetch()} />}
    </View>
  );

  const empty = active.isPending ? (
    <ActivityIndicator style={{ margin: SPACE.xl }} />
  ) : (
    <EmptyState
      icon={CalendarCheckIcon}
      title={off ? t('Attendance is off') : totalCount ? t('No results') : t('No staff to show')}
      description={off ? t('Turn it on in the web app: Staff attendance → Settings.') : totalCount ? undefined : t('People tracked by phone or ID card appear here.')}
      action={totalCount && (nFilters || q || tile) ? <Button title={t('Clear filters')} variant="outline" onPress={clearFilters} /> : undefined}
    />
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.background }}>
      {header}
      {top}
      {tab === 'person' ? (
        chosen ? (
          <PersonInsights key={chosen.objectId} objectId={chosen.objectId} name={chosen.name} embedded />
        ) : (
          <EmptyState icon={CalendarCheckIcon} title={t('Choose a staff member')} description={t('See their attendance %, check-in times, hours, leave left and patterns.')} action={<Button title={t('Choose')} onPress={() => setPick('person')} />} />
        )
      ) : tab === 'sheet' ? (
        <FlatList
          data={sheetPeople}
          keyExtractor={(p) => p.objectId}
          contentContainerStyle={{ padding: SPACE.md, gap: SPACE.sm, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={sheet.isRefetching} onRefresh={() => void sheet.refetch()} />}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => <PersonCard p={item} range={range} />}
          ListFooterComponent={
            sheetPeople.length ? (
              <View style={{ gap: 6, paddingTop: 4 }}>
                <View style={styles.legend}>
                  {[
                    ['#16a34a', t('Present')],
                    ['#d97706', t('Late')],
                    ['#e11d48', t('Absent')],
                    ['#2563eb', t('Leave')],
                    ['#7c3aed', t('WFH')],
                    ['#cbd5e1', t('Off')],
                  ].map(([col, l]) => (
                    <View key={l} style={styles.row}>
                      <View style={[styles.square, { backgroundColor: col, flex: 0, width: 10 }]} />
                      <Text size="xs" tone="muted">
                        {l}
                      </Text>
                    </View>
                  ))}
                </View>
                <Text size="xs" tone="muted">
                  {t('Download Excel or PDF from Reports → Staff attendance.')}
                </Text>
              </View>
            ) : undefined
          }
          ListEmptyComponent={empty}
        />
      ) : (
        <FlatList
          data={dayRows}
          keyExtractor={(r) => `${r.day}:${r.objectId}`}
          contentContainerStyle={{ padding: SPACE.md, gap: 6, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={board.isRefetching} onRefresh={() => void board.refetch()} />}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => <DayRow r={item} />}
          ListFooterComponent={
            can('attendance') ? (
              <Button title={t('Notices to staff')} icon={MegaphoneIcon} variant="ghost" onPress={() => router.push('/staff-notices')} style={{ marginTop: SPACE.sm }} />
            ) : undefined
          }
          ListEmptyComponent={empty}
        />
      )}

      <Modal visible={filtersOpen} transparent animationType="slide" onRequestClose={() => setFiltersOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setFiltersOpen(false)} />
        <SafeAreaView edges={['bottom']} style={[styles.sheet, { backgroundColor: c.card }]}>
          <View style={[styles.handle, { backgroundColor: c.border }]} />
          <View style={[styles.row, { paddingHorizontal: SPACE.lg }]}>
            <Text size="lg" weight="700" style={{ flex: 1 }}>
              {t('Filters')}
            </Text>
            <Pressable accessibilityRole="button" onPress={clearFilters} hitSlop={8}>
              <Text weight="600" style={{ color: c.primary }}>
                {t('Clear all')}
              </Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: SPACE.lg, gap: SPACE.md }} keyboardShouldPersistTaps="handled">
            {tab === 'sheet' && (
              <View style={{ gap: 8 }}>
                <Text size="sm" weight="600">
                  {t('Period')}
                </Text>
                <View style={styles.wrap}>
                  {(['week', 'month', 'last', 'custom'] as Period[]).map((p) => (
                    <Toggle key={p} label={{ week: t('Last 7 days'), month: t('This month'), last: t('Last month'), custom: t('Custom') }[p]} on={period === p} onPress={() => setPeriod(p)} />
                  ))}
                </View>
                {period === 'custom' && (
                  <View style={{ gap: 4 }}>
                    <View style={styles.row}>
                      <DateField
                        label={t('From')}
                        value={custom.from}
                        maximumDate={fromYmd(today)}
                        onChange={(from) => setCustom((c0) => ({ from, to: c0.to < from ? from : c0.to > addDays(from, SHEET_MAX_DAYS - 1) ? addDays(from, SHEET_MAX_DAYS - 1) : c0.to }))}
                      />
                      <DateField
                        label={t('To')}
                        value={custom.to}
                        maximumDate={fromYmd(today)}
                        onChange={(to) => setCustom((c0) => ({ to, from: c0.from > to ? to : c0.from < addDays(to, -(SHEET_MAX_DAYS - 1)) ? addDays(to, -(SHEET_MAX_DAYS - 1)) : c0.from }))}
                      />
                    </View>
                    <Text size="xs" tone="muted">
                      {t('Up to {{n}} days.', { n: SHEET_MAX_DAYS })}
                    </Text>
                  </View>
                )}
              </View>
            )}
            {(choices.branch.length > 1 || choices.shift.length > 1 || choices.site.length > 1) && (
              <View style={{ gap: SPACE.sm }}>
                <View style={styles.row}>
                  {choices.branch.length > 1 && <SelectField label={t('Branch')} value={branch ?? t('All')} onPress={() => setPick('branch')} />}
                  {choices.shift.length > 1 && <SelectField label={t('Shift')} value={shift ?? t('All')} onPress={() => setPick('shift')} />}
                </View>
                {choices.site.length > 1 && <SelectField label={t('Work site')} value={site ?? t('All')} onPress={() => setPick('site')} style={{ flex: 0 }} />}
              </View>
            )}
            {statusOptions.length > 0 && (
              <View style={{ gap: 8 }}>
                <Text size="sm" weight="600">
                  {tab === 'sheet' ? t('Status (any day)') : t('Status')}
                </Text>
                <View style={styles.wrap}>
                  {statusOptions.map((o) => (
                    <Toggle key={o.value} label={o.label} on={status === o.value} onPress={() => setStatus(status === o.value ? ALL : o.value)} />
                  ))}
                </View>
              </View>
            )}
            <View style={{ gap: 8 }}>
              <Text size="sm" weight="600">
                {tab === 'sheet' ? t('Show only (any day)') : t('Show only')}
              </Text>
              <View style={styles.wrap}>
                {SHOW.map((x) => {
                  const n = placed.filter(x.test).length;
                  const on = show.includes(x.key);
                  return <Toggle key={x.key} label={`${t(x.label)} ${n}`} on={on} dim={!n} onPress={() => setShow((s0) => (on ? s0.filter((k) => k !== x.key) : [...s0, x.key]))} />;
                })}
              </View>
            </View>
            <View style={{ gap: 8 }}>
              <Text size="sm" weight="600">
                {t('Sort by')}
              </Text>
              <Chips<Sort> value={tab === 'sheet' ? sheetSort : sort} onChange={tab === 'sheet' ? setSheetSort : setSort} options={tab === 'sheet' ? sheetSorts : daySorts} />
            </View>
          </ScrollView>
          <View style={{ paddingHorizontal: SPACE.lg, paddingBottom: SPACE.md }}>
            <Button title={tab === 'sheet' ? t('Show {{n}} staff', { n: sheetPeople.length }) : t('Show {{n}} staff', { n: dayRows.length })} onPress={() => setFiltersOpen(false)} />
          </View>
        </SafeAreaView>
        <PickerSheet
          open={pick === 'branch' || pick === 'shift' || pick === 'site'}
          title={pick === 'branch' ? t('Branch') : pick === 'shift' ? t('Shift') : t('Work site')}
          allLabel={t('All')}
          options={pick === 'branch' || pick === 'shift' || pick === 'site' ? choices[pick] : []}
          value={pick === 'branch' ? branch : pick === 'shift' ? shift : site}
          onChange={(v) => (pick === 'branch' ? setBranch(v) : pick === 'shift' ? setShift(v) : setSite(v))}
          onClose={() => setPick(null)}
        />
      </Modal>
      <PickerSheet
        open={pick === 'person'}
        title={t('Choose a staff member')}
        allLabel={t('None')}
        options={people.map((p) => ({ value: p.objectId, label: [p.name, p.branch].filter(Boolean).join(' · ') }))}
        value={person}
        onChange={setPerson}
        onClose={() => setPick(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  top: { padding: SPACE.md, gap: SPACE.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  segment: { flexDirection: 'row', borderRadius: 10, padding: 3 },
  segmentBtn: { flex: 1, minHeight: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  iconBtn: { width: 44, height: 42, borderWidth: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  dateBtn: { flex: 1, minHeight: 42, borderWidth: 1, borderRadius: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  tiles: { flexDirection: 'row', gap: 6 },
  tile: { flex: 1, borderWidth: 1, borderRadius: 10, paddingVertical: 6, alignItems: 'center' },
  summary: { flexDirection: 'row', borderWidth: 1, borderRadius: 10, paddingVertical: 8 },
  filterBtn: { minHeight: 44, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 6 },
  toggle: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, minHeight: 36, justifyContent: 'center' },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  dayRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  pill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  personCard: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  strip: { flexDirection: 'row', gap: 2 },
  square: { flex: 1, height: 14, borderRadius: 2, maxWidth: 14 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  badge: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, marginRight: 4 },
  backdrop: { flex: 1, backgroundColor: '#0006' },
  sheet: { maxHeight: '88%', borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingTop: 8 },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: SPACE.sm },
});
