import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { COLLECT_METHOD_LABELS, JOB_ACTIVE, JOB_CLOSED, JOB_STATUS_LABELS, STAFF_EXPENSE_CATEGORY_LABELS, STAFF_EXPENSE_STATUS_LABELS, type JobDto, type JobListDto, type JobStatus, type StaffExpenseDto, type StaffExpenseStatus } from '@veetracer/shared';
import { BriefcaseIcon, ChevronLeftIcon, ChevronRightIcon, MapPinIcon, PhoneIcon } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, FlatList, Image, Linking, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Card, Chips, EmptyState, ErrorBanner, Field, Pill, Text } from '@/components/ui';
import { useAuth } from '@/features/auth/auth';
import { addDays, localToday } from '@/features/attendance/attendance-format';
import { StaffDay } from '@/features/jobs/StaffDay';
import { api, errorMessage } from '@/lib/api';
import { apiUrl } from '@/lib/config';
import { session } from '@/lib/session';
import { SPACE, useColors } from '@/lib/theme';

type Filter = 'OPEN' | 'PENDING_APPROVAL' | 'UNASSIGNED' | 'ACTIVE' | 'COMPLETED' | 'FAILED';
const FILTER_STATUSES: Record<Filter, string> = {
  OPEN: ['PENDING_APPROVAL', 'UNASSIGNED', ...JOB_ACTIVE].join(','),
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  UNASSIGNED: 'UNASSIGNED',
  ACTIVE: JOB_ACTIVE.join(','),
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED,CANCELLED,REJECTED',
};
const COLOR: Partial<Record<JobStatus, string>> = { PENDING_APPROVAL: '#d97706', UNASSIGNED: '#64748b', ASSIGNED: '#2563eb', ACCEPTED: '#2563eb', ON_THE_WAY: '#7c3aed', ARRIVED: '#0d9488', IN_PROGRESS: '#0d9488', COMPLETED: '#059669', FAILED: '#e11d48', CANCELLED: '#64748b', REJECTED: '#64748b' };
const hm = (m: number | null) => (m == null ? '' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const away = (m: number | null | undefined) => (m == null ? '' : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
const dayLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

function JobCard({ j, canEdit }: { j: JobDto; canEdit: boolean }) {
  const { t } = useTranslation();
  const c = useColors();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState<null | 'REJECTED' | 'CANCELLED'>(null);
  const [note, setNote] = useState('');
  const move = useMutation({
    mutationFn: (v: { status: JobStatus; note?: string }) => api.put(`/jobs/${j.id}/status`, v),
    onSuccess: () => {
      setWhy(null);
      setNote('');
      void qc.invalidateQueries({ queryKey: ['jobs'] });
    },
    onError: (e) => Alert.alert(t('Could not save'), errorMessage(e)),
  });
  const navigate = () => {
    if (j.lat == null || j.lng == null) return;
    const url = Platform.OS === 'ios' ? `http://maps.apple.com/?daddr=${j.lat},${j.lng}` : `google.navigation:q=${j.lat},${j.lng}`;
    Linking.openURL(url).catch(() => Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${j.lat},${j.lng}`));
  };
  const steps: [string, string | null][] = [
    ['Accepted', j.acceptedAt],
    ['On the way', j.startedAt],
    ['Arrived', j.arrivedAt],
    ['Work started', j.workStartedAt],
    ['Finished', j.completedAt],
  ];
  return (
    <Pressable onPress={() => setOpen((o) => !o)} accessibilityRole="button" accessibilityState={{ expanded: open }}>
      <Card style={{ gap: 6 }}>
        <View style={styles.row}>
          <View style={[styles.bar, { backgroundColor: j.typeColor || c.primary }]} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text weight="700" numberOfLines={open ? undefined : 1}>
              {j.title}
            </Text>
            <Text size="sm" tone="muted" numberOfLines={1}>
              {[j.number, j.customerName, j.windowFrom != null ? `${hm(j.windowFrom)}${j.windowTo != null ? `–${hm(j.windowTo)}` : ''}` : null].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <Pill label={t(JOB_STATUS_LABELS[j.status])} color={COLOR[j.status] ?? '#64748b'} />
        </View>
        <Text size="sm">
          {j.assigneeName ?? t('Not assigned')}
          {j.late ? ` · ${t('Late')}` : ''}
          {j.rating ? ` · ${'★'.repeat(j.rating)}` : ''}
        </Text>
        {j.awayFromPlace || j.doneTooFast ? (
          <View style={styles.row}>
            {j.awayFromPlace ? <Pill label={t('Away from place')} color="#e11d48" /> : null}
            {j.doneTooFast ? <Pill label={t('Too fast')} color="#d97706" /> : null}
          </View>
        ) : null}
        {open && (
          <View style={{ gap: SPACE.sm, paddingTop: 4 }}>
            {j.address ? <Text size="sm">{j.address}</Text> : null}
            {j.description ? <Text size="sm" tone="muted">{j.description}</Text> : null}
            <View style={{ gap: 2 }}>
              {steps
                .filter(([, at]) => at)
                .map(([label, at]) => (
                  <Text key={label} size="xs" tone="muted">
                    {t(label)} {clock(at)}
                  </Text>
                ))}
              {j.travelKm != null && <Text size="xs" tone="muted">{t('Travel {{km}} km', { km: j.travelKm.toFixed(1) })}</Text>}
              {j.onSiteMin != null && <Text size="xs" tone="muted">{t('On site {{min}} min', { min: j.onSiteMin })}</Text>}
              {(j.photoCount > 0 || j.hasSignature || j.otpVerified) && (
                <Text size="xs" tone="muted">{[j.photoCount ? t('{{n}} photos', { n: j.photoCount }) : null, j.hasSignature ? t('Signed') : null, j.otpVerified ? t('Customer code verified') : null].filter(Boolean).join(' · ')}</Text>
              )}
              {j.completedDistM != null || j.arrivedDistM != null ? (
                <Text size="xs" style={{ color: j.awayFromPlace ? '#e11d48' : c.mutedForeground }}>
                  {[j.arrivedDistM != null ? t('Arrived {{d}} from the job place', { d: away(j.arrivedDistM) }) : null, j.completedDistM != null ? t('Completed {{d}} from the job place', { d: away(j.completedDistM) }) : null].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
              {j.collected != null ? <Text size="sm">{t('Received {{amount}}', { amount: inr(j.collected) })}{j.collectMethod ? ` · ${t(COLLECT_METHOD_LABELS[j.collectMethod])}` : ''}{j.collectRef ? ` · ${j.collectRef}` : ''}</Text> : null}
              {j.orderItems.length ? (
                <Text size="sm">
                  {t('Order')}: {j.orderItems.map((x) => `${x.name} × ${x.qty}`).join(', ')} · {inr(j.orderItems.reduce((n, x) => n + x.qty * x.rate, 0))}
                </Text>
              ) : null}
              {j.closeReason ? <Text size="sm" style={{ color: '#b45309' }}>{t('Reason')}: {j.closeReason}</Text> : null}
              {j.byStaff ? <Text size="xs" tone="muted">{t('Added by staff on the phone')}</Text> : null}
            </View>
            <View style={[styles.row, { flexWrap: 'wrap' }]}>
              {j.lat != null && <Button title={t('Navigate')} icon={MapPinIcon} variant="outline" onPress={navigate} />}
              {j.contactMobile ? <Button title={t('Call')} icon={PhoneIcon} variant="outline" onPress={() => void Linking.openURL(`tel:${j.contactMobile}`)} /> : null}
            </View>
            {canEdit && j.status === 'PENDING_APPROVAL' && !why && (
              <View style={styles.row}>
                <Button title={t('Approve')} onPress={() => move.mutate({ status: 'ACCEPTED' })} loading={move.isPending} />
                <Button title={t('Reject')} variant="outline" onPress={() => setWhy('REJECTED')} />
              </View>
            )}
            {canEdit && !JOB_CLOSED.includes(j.status) && j.status !== 'PENDING_APPROVAL' && !why && <Button title={t('Cancel job')} variant="outline" onPress={() => setWhy('CANCELLED')} />}
            {why && (
              <View style={{ gap: SPACE.sm }}>
                <Field label={t('Reason')} value={note} onChangeText={setNote} maxLength={300} />
                <View style={styles.row}>
                  <Button title={why === 'REJECTED' ? t('Reject') : t('Cancel job')} variant="destructive" disabled={!note.trim()} loading={move.isPending} onPress={() => move.mutate({ status: why, note: note.trim() })} />
                  <Button title={t('Back')} variant="ghost" onPress={() => setWhy(null)} />
                </View>
              </View>
            )}
          </View>
        )}
      </Card>
    </Pressable>
  );
}

/** Field jobs for the admin on the phone: one day at a time, filter by status, approve staff jobs, cancel. */
export default function JobsScreen() {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'jobs' | 'expenses'>('jobs');
  const modes = <Chips options={[{ value: 'jobs' as const, label: t('Jobs') }, { value: 'expenses' as const, label: t('Expense claims') }]} value={mode} onChange={setMode} />;
  return mode === 'jobs' ? <JobsList header={modes} /> : <ExpensesList header={modes} />;
}
/** Monday of the week of `day`. */
const weekStart = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

/**
 * Week strip: ◀ week ▶ and seven day buttons with how many jobs each day has (the old view only stepped one day at a
 * time). Tapping the week title goes back to today.
 */
function WeekStrip({ day, onDay }: { day: string; onDay: (d: string) => void }) {
  const { t } = useTranslation();
  const c = useColors();
  const today = localToday();
  const mon = weekStart(day);
  const sun = addDays(mon, 6);
  const days = Array.from({ length: 7 }, (_, i) => addDays(mon, i));
  const week = useQuery({
    queryKey: ['jobs', 'phone-week', mon],
    queryFn: ({ signal }) => api.get<JobListDto>('/jobs', { from: mon, to: sun, pageSize: 500 }, signal),
    refetchInterval: 120_000,
  });
  const per = new Map<string, number>();
  for (const j of week.data?.jobs ?? []) per.set(j.day, (per.get(j.day) ?? 0) + 1);
  const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, o);
  return (
    <View style={{ gap: SPACE.sm }}>
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        <Button title="" icon={ChevronLeftIcon} variant="ghost" accessibilityLabel={t('Previous week')} onPress={() => onDay(addDays(day, -7))} />
        <Pressable onPress={() => onDay(today)} accessibilityRole="button" style={{ alignItems: 'center' }}>
          <Text weight="700">{day === today ? t('Today') : dayLabel(day)}</Text>
          <Text size="xs" tone="muted">
            {`${fmt(mon, { day: 'numeric', month: 'short' })} – ${fmt(sun, { day: 'numeric', month: 'short' })}`}
            {day !== today ? ` · ${t('Tap for today')}` : ''}
          </Text>
        </Pressable>
        <Button title="" icon={ChevronRightIcon} variant="ghost" accessibilityLabel={t('Next week')} onPress={() => onDay(addDays(day, 7))} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, flexGrow: 1, justifyContent: 'space-between' }}>
        {days.map((d) => {
          const on = d === day;
          const n = per.get(d) ?? 0;
          return (
            <Pressable key={d} onPress={() => onDay(d)} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${dayLabel(d)}, ${n}`}
              style={{ minWidth: 44, paddingVertical: 8, paddingHorizontal: 4, borderRadius: 12, alignItems: 'center', gap: 2, backgroundColor: on ? c.primary : 'transparent', borderWidth: 1, borderColor: on ? c.primary : d === today ? c.primary : c.border }}>
              <Text size="xs" style={{ color: on ? c.primaryForeground : c.mutedForeground }}>{fmt(d, { weekday: 'short' })}</Text>
              <Text weight="700" style={{ color: on ? c.primaryForeground : c.foreground }}>{fmt(d, { day: 'numeric' })}</Text>
              <Text size="xs" weight="600" style={{ color: on ? c.primaryForeground : n ? c.primary : c.mutedForeground }}>{n ? String(n) : '·'}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

function JobsList({ header }: { header: ReactNode }) {
  const { t } = useTranslation();
  const c = useColors();
  const { can } = useAuth();
  const [day, setDay] = useState(localToday());
  const [filter, setFilter] = useState<Filter>('OPEN');
  // By staff (with the map) is the admin's default; List is the old one-card-per-job view.
  const [view, setView] = useState<'staff' | 'list'>('staff');
  const q = useQuery({
    queryKey: ['jobs', 'phone', day, view === 'staff' ? 'ALL' : filter],
    queryFn: ({ signal }) => api.get<JobListDto>('/jobs', { from: day, to: day, ...(view === 'staff' ? {} : { status: FILTER_STATUSES[filter] }), pageSize: view === 'staff' ? 500 : 200 }, signal),
    refetchInterval: view === 'staff' ? 30_000 : 60_000,
  });
  const counts = q.data?.counts ?? {};
  const sum = (s: string) => s.split(',').reduce((n, x) => n + (counts[x as JobStatus] ?? 0), 0);
  const filters: { value: Filter; label: string; count?: number }[] = [
    { value: 'OPEN', label: t('Open'), count: sum(FILTER_STATUSES.OPEN) },
    { value: 'PENDING_APPROVAL', label: t('To approve'), count: sum('PENDING_APPROVAL') },
    { value: 'UNASSIGNED', label: t('Not assigned'), count: sum('UNASSIGNED') },
    { value: 'ACTIVE', label: t('In progress'), count: sum(FILTER_STATUSES.ACTIVE) },
    { value: 'COMPLETED', label: t('Done'), count: sum('COMPLETED') },
    { value: 'FAILED', label: t('Not done'), count: sum(FILTER_STATUSES.FAILED) },
  ];
  return (
    <FlatList
      data={view === 'staff' ? [] : (q.data?.jobs ?? [])}
      keyExtractor={(j) => j.id}
      contentContainerStyle={{ padding: SPACE.lg, gap: SPACE.md, paddingBottom: 48 }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} colors={[c.primary]} />}
      ListHeaderComponent={
        <View style={{ gap: SPACE.md }}>
          {header}
          <WeekStrip day={day} onDay={setDay} />
          <Chips options={[{ value: 'staff' as const, label: t('By staff') }, { value: 'list' as const, label: t('List') }]} value={view} onChange={setView} />
          {view === 'list' ? <Chips options={filters} value={filter} onChange={setFilter} /> : null}
          {view === 'staff' && q.data ? <StaffDay day={day} jobs={q.data.jobs} renderJob={(j) => <JobCard j={j} canEdit={can('jobs', 'edit')} />} /> : null}
          {q.isError && <ErrorBanner message={errorMessage(q.error)} onRetry={() => void q.refetch()} />}
          {q.isPending && <ActivityIndicator />}
        </View>
      }
      ListEmptyComponent={view === 'staff' || q.isPending || q.isError ? undefined : <EmptyState icon={BriefcaseIcon} title={t('No jobs')} description={t('Create and assign jobs on the website: Field jobs.')} />}
      renderItem={({ item }) => <JobCard j={item} canEdit={can('jobs', 'edit')} />}
    />
  );
}

const EXPENSE_COLOR: Record<StaffExpenseStatus, string> = { PENDING: '#d97706', APPROVED: '#059669', PAID: '#2563eb', REJECTED: '#e11d48' };

/** Staff expense claims of the last 60 days: approve, reject with a reason, mark paid. */
function ExpensesList({ header }: { header: ReactNode }) {
  const { t } = useTranslation();
  const c = useColors();
  const { can } = useAuth();
  const [status, setStatus] = useState<StaffExpenseStatus>('PENDING');
  const to = localToday();
  const from = addDays(to, -60);
  const q = useQuery({
    queryKey: ['jobs', 'expenses', from, to],
    queryFn: ({ signal }) => api.get<StaffExpenseDto[]>('/jobs/expenses', { from, to }, signal),
    refetchInterval: 60_000,
  });
  const all = q.data ?? [];
  const list = all.filter((x) => x.status === status);
  const total = (s: StaffExpenseStatus) => all.filter((x) => x.status === s).reduce((n, x) => n + x.amount, 0);
  const options = (['PENDING', 'APPROVED', 'PAID', 'REJECTED'] as const).map((s) => ({ value: s, label: `${t(STAFF_EXPENSE_STATUS_LABELS[s])} ${inr(total(s))}`, count: all.filter((x) => x.status === s).length }));
  return (
    <FlatList
      data={list}
      keyExtractor={(x) => x.id}
      contentContainerStyle={{ padding: SPACE.lg, gap: SPACE.md, paddingBottom: 48 }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} colors={[c.primary]} />}
      ListHeaderComponent={
        <View style={{ gap: SPACE.md }}>
          {header}
          <Text size="sm" tone="muted">{t('Last 60 days')}</Text>
          <Chips options={options} value={status} onChange={setStatus} />
          {q.isError && <ErrorBanner message={errorMessage(q.error)} onRetry={() => void q.refetch()} />}
          {q.isPending && <ActivityIndicator />}
        </View>
      }
      ListEmptyComponent={q.isPending || q.isError ? undefined : <EmptyState icon={BriefcaseIcon} title={t('No claims')} description={t('Staff add expense claims in the Tracker app: Jobs → My expenses.')} />}
      renderItem={({ item }) => <ExpenseCard x={item} canApprove={can('jobs', 'approve')} />}
    />
  );
}

function ExpenseCard({ x, canApprove }: { x: StaffExpenseDto; canApprove: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [rejecting, setRejecting] = useState(false);
  const [why, setWhy] = useState('');
  const [photo, setPhoto] = useState(false);
  const decide = useMutation({
    mutationFn: (v: { status: StaffExpenseStatus; note?: string }) => api.put(`/jobs/expenses/${x.id}/decision`, v),
    onSuccess: () => {
      setRejecting(false);
      setWhy('');
      void qc.invalidateQueries({ queryKey: ['jobs', 'expenses'] });
    },
    onError: (e) => Alert.alert(t('Could not save'), errorMessage(e)),
  });
  const token = session.getAccessToken();
  const company = session.getCompanyId();
  const headers: Record<string, string> = { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(company ? { 'X-Company-Id': company } : {}) };
  return (
    <Card style={{ gap: 6 }}>
      <View style={styles.row}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text weight="700">
            {x.name ?? '—'} · {inr(x.amount)}
          </Text>
          <Text size="sm" tone="muted">
            {[t(STAFF_EXPENSE_CATEGORY_LABELS[x.category]), dayLabel(x.day), x.jobNumber].filter(Boolean).join(' · ')}
          </Text>
        </View>
        <Pill label={t(STAFF_EXPENSE_STATUS_LABELS[x.status])} color={EXPENSE_COLOR[x.status]} />
      </View>
      {x.note ? <Text size="sm">{x.note}</Text> : null}
      {x.decisionNote ? <Text size="sm" tone="muted">{t('Reason')}: {x.decisionNote}</Text> : null}
      {x.hasPhoto ? (
        photo ? (
          <Image source={{ uri: `${apiUrl()}/jobs/expenses/${x.id}/photo`, headers }} style={styles.bill} resizeMode="contain" />
        ) : (
          <Button title={t('Show bill photo')} variant="ghost" onPress={() => setPhoto(true)} />
        )
      ) : null}
      {canApprove && x.status === 'PENDING' && !rejecting ? (
        <View style={styles.row}>
          <Button title={t('Approve')} onPress={() => decide.mutate({ status: 'APPROVED' })} loading={decide.isPending} />
          <Button title={t('Reject')} variant="outline" onPress={() => setRejecting(true)} />
        </View>
      ) : null}
      {canApprove && x.status === 'APPROVED' ? <Button title={t('Mark paid')} variant="outline" onPress={() => decide.mutate({ status: 'PAID' })} loading={decide.isPending} /> : null}
      {rejecting ? (
        <View style={{ gap: SPACE.sm }}>
          <Field label={t('Reason')} value={why} onChangeText={setWhy} maxLength={300} />
          <View style={styles.row}>
            <Button title={t('Reject')} variant="destructive" disabled={!why.trim()} loading={decide.isPending} onPress={() => decide.mutate({ status: 'REJECTED', note: why.trim() })} />
            <Button title={t('Back')} variant="ghost" onPress={() => setRejecting(false)} />
          </View>
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  bill: { width: '100%', height: 260, borderRadius: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  bar: { width: 4, alignSelf: 'stretch', borderRadius: 2 },
});
