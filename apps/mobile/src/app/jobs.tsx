import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { JOB_ACTIVE, JOB_CLOSED, JOB_STATUS_LABELS, type JobDto, type JobListDto, type JobStatus } from '@veetracer/shared';
import { BriefcaseIcon, ChevronLeftIcon, ChevronRightIcon, MapPinIcon, PhoneIcon } from 'lucide-react-native';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, FlatList, Linking, Platform, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { Button, Card, Chips, EmptyState, ErrorBanner, Field, Pill, Text } from '@/components/ui';
import { useAuth } from '@/features/auth/auth';
import { addDays, localToday } from '@/features/attendance/attendance-format';
import { api, errorMessage } from '@/lib/api';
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
  const c = useColors();
  const { can } = useAuth();
  const [day, setDay] = useState(localToday());
  const [filter, setFilter] = useState<Filter>('OPEN');
  const q = useQuery({
    queryKey: ['jobs', 'phone', day, filter],
    queryFn: ({ signal }) => api.get<JobListDto>('/jobs', { from: day, to: day, status: FILTER_STATUSES[filter], pageSize: 200 }, signal),
    refetchInterval: 60_000,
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
      data={q.data?.jobs ?? []}
      keyExtractor={(j) => j.id}
      contentContainerStyle={{ padding: SPACE.lg, gap: SPACE.md, paddingBottom: 48 }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} colors={[c.primary]} />}
      ListHeaderComponent={
        <View style={{ gap: SPACE.md }}>
          <View style={[styles.row, { justifyContent: 'space-between' }]}>
            <Button title="" icon={ChevronLeftIcon} variant="ghost" accessibilityLabel={t('Previous day')} onPress={() => setDay(addDays(day, -1))} />
            <Pressable onPress={() => setDay(localToday())} accessibilityRole="button">
              <Text weight="700">{day === localToday() ? t('Today') : dayLabel(day)}</Text>
            </Pressable>
            <Button title="" icon={ChevronRightIcon} variant="ghost" accessibilityLabel={t('Next day')} onPress={() => setDay(addDays(day, 1))} />
          </View>
          <Chips options={filters} value={filter} onChange={setFilter} />
          {q.isError && <ErrorBanner message={errorMessage(q.error)} onRetry={() => void q.refetch()} />}
          {q.isPending && <ActivityIndicator />}
        </View>
      }
      ListEmptyComponent={q.isPending || q.isError ? undefined : <EmptyState icon={BriefcaseIcon} title={t('No jobs')} description={t('Create and assign jobs on the website: Field jobs.')} />}
      renderItem={({ item }) => <JobCard j={item} canEdit={can('jobs', 'edit')} />}
    />
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  bar: { width: 4, alignSelf: 'stretch', borderRadius: 2 },
});
