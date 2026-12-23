import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { REQUEST_KIND_LABELS, type AttendanceRequestDto, type AttendanceRequestKind, type CompanyHolidayDto, type PersonLeaveBalancesDto } from '@veetracer/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { CalendarCheckIcon, CheckIcon, MegaphoneIcon, PartyPopperIcon, PlusIcon, XIcon } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { Button, Card, Chips, EmptyState, ErrorBanner, Field, Pill, Text } from '@/components/ui';
import { useAuth } from '@/features/auth/auth';
import { addDays, localToday } from '@/features/attendance/attendance-format';
import { api, errorMessage } from '@/lib/api';
import { SPACE, useColors } from '@/lib/theme';

type Tab = 'PENDING' | 'DECIDED' | 'HOLIDAYS';

export const KIND_COLOR: Record<AttendanceRequestKind, string> = {
  LEAVE: '#2563eb',
  WFH: '#7c3aed',
  PERMISSION: '#d97706',
  ON_DUTY: '#0d9488',
  TOUR: '#0284c7',
  CORRECTION: '#64748b',
};
const STATUS_COLOR = { PENDING: '#d97706', APPROVED: '#059669', REJECTED: '#e11d48', CANCELLED: '#64748b' } as const;
const STATUS_LABEL = { PENDING: 'Waiting', APPROVED: 'Approved', REJECTED: 'Not approved', CANCELLED: 'Cancelled' } as const;

const hm = (min: number | null) => (min == null ? '' : `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`);
const fmtDay = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', weekday: 'short' });
const overlaps = (a: AttendanceRequestDto, b: AttendanceRequestDto) => a.fromDay <= b.toDay && b.fromDay <= a.toDay;

/** When and how long, in one line: "Mon 29 Dec – Wed 31 Dec · 3 days", "Tue 23 Dec · 14:00–16:00". */
function when(r: AttendanceRequestDto, t: (k: string, o?: Record<string, unknown>) => string): string {
  const dates = r.fromDay === r.toDay ? fmtDay(r.fromDay) : `${fmtDay(r.fromDay)} – ${fmtDay(r.toDay)}`;
  if (r.fromMin != null && r.toMin != null) return `${dates} · ${hm(r.fromMin)}–${hm(r.toMin)}`;
  const half = r.half === 'FIRST' ? t('First half') : r.half === 'SECOND' ? t('Second half') : null;
  const days = r.days ? t(r.days === 1 ? '{{n}} day' : '{{n}} days', { n: r.days }) : null;
  return [dates, half, days].filter(Boolean).join(' · ');
}

function RequestCard({ r, all, balances, canEdit }: { r: AttendanceRequestDto; all: AttendanceRequestDto[]; balances?: PersonLeaveBalancesDto; canEdit: boolean }) {
  const { t } = useTranslation();
  const c = useColors();
  const qc = useQueryClient();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const decide = useMutation({
    mutationFn: (approve: boolean) => api.put<AttendanceRequestDto>(`/attendance/requests/${r.id}/decision`, { approve, note: note.trim() || undefined }),
    onSuccess: () => {
      setRejecting(false);
      void qc.invalidateQueries({ queryKey: ['attendance-requests'] });
      void qc.invalidateQueries({ queryKey: ['leave-balances'] });
      void qc.invalidateQueries({ queryKey: ['attendance'] });
    },
  });

  const kind = r.kind === 'LEAVE' && r.leaveTypeName ? r.leaveTypeName : t(REQUEST_KIND_LABELS[r.kind]);
  // Checks the admin would otherwise look up: leave left after this one, and who else is away then.
  const checks: { text: string; color: string }[] = [];
  if (r.status === 'PENDING') {
    if (r.kind === 'LEAVE' && r.leaveTypeId) {
      const b = balances?.balances.find((x) => x.leaveTypeId === r.leaveTypeId);
      if (b && b.left != null) {
        const after = b.left - r.days;
        checks.push(
          after >= 0
            ? { text: t('{{name}} left after this: {{n}} of {{of}}', { name: b.code, n: after, of: (b.perYear ?? 0) + b.adjusted }), color: '#059669' }
            : { text: t('Not enough {{name}}: {{n}} left', { name: b.code, n: b.left }), color: '#e11d48' },
        );
      }
    }
    if (r.kind === 'LEAVE' || r.kind === 'WFH' || r.kind === 'TOUR') {
      const away = new Set(all.filter((o) => o.id !== r.id && o.objectId !== r.objectId && o.status === 'APPROVED' && (o.kind === 'LEAVE' || o.kind === 'TOUR') && overlaps(o, r)).map((o) => o.name));
      if (away.size) checks.push({ text: t('Also away then: {{names}}', { names: [...away].slice(0, 3).join(', ') + (away.size > 3 ? ` +${away.size - 3}` : '') }), color: '#d97706' });
    }
    if (r.fromDay < localToday()) checks.push({ text: t('For a past day'), color: c.mutedForeground });
  }

  return (
    <Card style={{ gap: 8 }}>
      <View style={styles.row}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text weight="600" numberOfLines={1}>
            {r.name}
          </Text>
          <Text size="xs" tone="muted">
            {t('Asked {{when}}', { when: new Date(r.createdAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) })}
            {r.byAdmin ? ` · ${t('Added by admin')}` : ''}
          </Text>
        </View>
        <Pill label={kind} color={KIND_COLOR[r.kind]} />
      </View>
      <Text size="sm" weight="600">
        {when(r, t)}
      </Text>
      {r.reason ? (
        <Text size="sm" tone="muted">
          “{r.reason}”
        </Text>
      ) : null}
      {checks.length > 0 && (
        <View style={styles.tags}>
          {checks.map((x) => (
            <View key={x.text} style={[styles.tag, { backgroundColor: `${x.color}1a` }]}>
              <Text size="xs" weight="600" style={{ color: x.color }}>
                {x.text}
              </Text>
            </View>
          ))}
        </View>
      )}
      {r.status !== 'PENDING' && (
        <View style={styles.row}>
          <Pill label={t(STATUS_LABEL[r.status])} color={STATUS_COLOR[r.status]} />
          <Text size="xs" tone="muted" style={{ flex: 1 }} numberOfLines={2}>
            {[r.decidedBy, r.decidedAt && new Date(r.decidedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }), r.decisionNote].filter(Boolean).join(' · ')}
          </Text>
        </View>
      )}
      {r.status === 'PENDING' && canEdit && (
        <View style={{ gap: SPACE.sm }}>
          {rejecting && <Field label={t('Note to staff (optional)')} value={note} onChangeText={setNote} maxLength={300} placeholder={t('Why not approved?')} />}
          {decide.isError && <ErrorBanner message={errorMessage(decide.error)} />}
          <View style={styles.row}>
            {rejecting ? (
              <>
                <Button title={t('Back')} variant="ghost" onPress={() => setRejecting(false)} style={{ flex: 1 }} />
                <Button title={t('Not approve')} icon={XIcon} variant="destructive" loading={decide.isPending} onPress={() => decide.mutate(false)} style={{ flex: 1 }} />
              </>
            ) : (
              <>
                <Button title={t('Not approve')} icon={XIcon} variant="outline" onPress={() => setRejecting(true)} style={{ flex: 1 }} />
                <Button title={t('Approve')} icon={CheckIcon} loading={decide.isPending} onPress={() => decide.mutate(true)} style={{ flex: 1 }} />
              </>
            )}
          </View>
        </View>
      )}
    </Card>
  );
}

/** Staff requests (leave, work from home, permission, on duty, on tour, attendance correction): approve on the phone. Holidays are listed; they're edited on the web. */
export default function AttendanceRequestsScreen() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const params = useLocalSearchParams<{ objectId?: string }>();
  const [tab, setTab] = useState<Tab>('PENDING');
  const [person, setPerson] = useState<string | undefined>(params.objectId);
  const from = addDays(localToday(), -92);

  const list = useQuery({
    queryKey: ['attendance-requests', from],
    queryFn: ({ signal }) => api.get<AttendanceRequestDto[]>('/attendance/requests', { from }, signal),
    refetchInterval: 60_000,
  });
  const balances = useQuery({
    queryKey: ['leave-balances'],
    queryFn: ({ signal }) => api.get<PersonLeaveBalancesDto[]>('/attendance/leave-balances', {}, signal),
  });
  const holidays = useQuery({
    queryKey: ['attendance-holidays'],
    queryFn: ({ signal }) => api.get<CompanyHolidayDto[]>('/attendance/holidays', {}, signal),
    enabled: tab === 'HOLIDAYS',
  });

  const all = useMemo(() => list.data ?? [], [list.data]);
  const pending = all.filter((r) => r.status === 'PENDING').length;
  const byPerson = useMemo(() => new Map((balances.data ?? []).map((b) => [b.objectId, b])), [balances.data]);
  const shown = useMemo(
    () =>
      all
        .filter((r) => (tab === 'PENDING' ? r.status === 'PENDING' : r.status !== 'PENDING') && (!person || r.objectId === person))
        .sort((a, b) => (tab === 'PENDING' ? a.createdAt.localeCompare(b.createdAt) : (b.decidedAt ?? b.createdAt).localeCompare(a.decidedAt ?? a.createdAt))),
    [all, tab, person],
  );
  const personName = person ? all.find((r) => r.objectId === person)?.name : undefined;
  const active = tab === 'HOLIDAYS' ? holidays : list;
  const today = localToday();

  return (
    <FlatList<AttendanceRequestDto | CompanyHolidayDto>
      data={tab === 'HOLIDAYS' ? (holidays.data ?? []) : shown}
      keyExtractor={(x) => x.id}
      contentContainerStyle={{ padding: SPACE.lg, gap: SPACE.sm, flexGrow: 1 }}
      refreshControl={<RefreshControl refreshing={active.isRefetching} onRefresh={() => void active.refetch()} />}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View style={{ gap: SPACE.sm, marginBottom: SPACE.xs }}>
          {can('attendance', 'edit') && (
            <View style={styles.row}>
              <Button title={t('Add for staff')} icon={PlusIcon} variant="outline" onPress={() => router.push('/attendance-add')} style={{ flex: 1 }} />
              <Button title={t('Notices')} icon={MegaphoneIcon} variant="outline" onPress={() => router.push('/staff-notices')} style={{ flex: 1 }} />
            </View>
          )}
          <Chips
            value={tab}
            onChange={setTab}
            options={[
              { value: 'PENDING', label: t('Waiting'), count: pending, color: pending ? '#d97706' : undefined },
              { value: 'DECIDED', label: t('Decided') },
              { value: 'HOLIDAYS', label: t('Holidays') },
            ]}
          />
          {person && tab !== 'HOLIDAYS' && (
            <View style={styles.row}>
              <Text size="sm" tone="muted" style={{ flex: 1 }}>
                {t('Showing {{name}} only', { name: personName ?? t('one person') })}
              </Text>
              <Button title={t('Show all')} variant="ghost" onPress={() => setPerson(undefined)} />
            </View>
          )}
          {active.isError && <ErrorBanner message={errorMessage(active.error)} onRetry={() => void active.refetch()} />}
          {tab === 'HOLIDAYS' && (
            <Text size="xs" tone="muted">
              {t('Add or remove holidays in the web app: Staff attendance → Holidays.')}
            </Text>
          )}
        </View>
      }
      renderItem={({ item }) =>
        'kind' in item ? (
          <RequestCard r={item} all={all} balances={byPerson.get(item.objectId)} canEdit={can('attendance', 'edit')} />
        ) : (
          <Card style={{ opacity: item.day < today ? 0.55 : 1 }}>
            <View style={styles.row}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text weight="600">{item.name}</Text>
                <Text size="xs" tone="muted">
                  {[fmtDay(item.day), item.branchName ?? t('All branches')].join(' · ')}
                </Text>
              </View>
              {item.day === today && <Pill label={t('Today')} color="#059669" />}
            </View>
          </Card>
        )
      }
      ListEmptyComponent={
        active.isPending ? (
          <ActivityIndicator style={{ margin: SPACE.xl }} />
        ) : tab === 'HOLIDAYS' ? (
          <EmptyState icon={PartyPopperIcon} title={t('No holidays this year')} description={t('Add them in the web app: Staff attendance → Holidays.')} />
        ) : (
          <EmptyState
            icon={CalendarCheckIcon}
            title={tab === 'PENDING' ? t('Nothing waiting') : t('No decided requests')}
            description={t('Staff ask for leave, work from home and permission in the VeeTrax Tracker app.')}
          />
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tag: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
});
