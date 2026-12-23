import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NOTICE_BODY_MAX, NOTICE_TITLE_MAX, noticeError, type AttendanceDayDto, type NoticeAudience, type StaffNoticeDto } from '@veetracer/shared';
import { BellRingIcon, CheckIcon, MegaphoneIcon, PlusIcon, Trash2Icon } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { SwitchRow } from '@/components/form';
import { Button, Card, Chips, EmptyState, ErrorBanner, Field, Pill, SearchInput, Text } from '@/components/ui';
import { useAuth } from '@/features/auth/auth';
import { localToday } from '@/features/attendance/attendance-format';
import { api, errorMessage } from '@/lib/api';
import { SPACE, useColors } from '@/lib/theme';

type Until = '1' | '7' | '30' | 'none';
const DAY_MS = 86_400_000;

/** Write a notice: everyone, or chosen people. Branch audiences are set on the web. */
function NewNotice({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const c = useColors();
  const qc = useQueryClient();
  const today = localToday();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [important, setImportant] = useState(false);
  const [audience, setAudience] = useState<Extract<NoticeAudience, 'ALL' | 'PEOPLE'>>('ALL');
  const [picked, setPicked] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [until, setUntil] = useState<Until>('7');

  const staff = useQuery({ queryKey: ['attendance', today], queryFn: ({ signal }) => api.get<AttendanceDayDto>('/attendance', { day: today }, signal), enabled: audience === 'PEOPLE' });
  const people = useMemo(() => [...new Map((staff.data?.rows ?? []).map((r) => [r.objectId, r])).values()].sort((a, b) => a.name.localeCompare(b.name)), [staff.data]);
  const shown = people.filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()));

  const startsAt = new Date().toISOString();
  const endsAt = until === 'none' ? null : new Date(Date.now() + Number(until) * DAY_MS).toISOString();
  const input = { title: title.trim(), body: body.trim(), important, audience, branchIds: [], objectIds: audience === 'PEOPLE' ? picked : [], startsAt, endsAt };
  const problem = noticeError(input);
  const save = useMutation({
    mutationFn: () => api.post<StaffNoticeDto>('/attendance/notices', input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff-notices'] });
      onDone();
    },
  });

  return (
    <Card style={{ gap: SPACE.md }}>
      <Field label={t('Title')} value={title} onChangeText={setTitle} maxLength={NOTICE_TITLE_MAX} placeholder={t('e.g. Office closed on Friday')} />
      <Field label={t('Message')} value={body} onChangeText={setBody} maxLength={NOTICE_BODY_MAX} multiline style={{ minHeight: 96, textAlignVertical: 'top' }} />
      <SwitchRow label={t('Important')} hint={t('Pinned on top of the Tracker Home screen until it ends')} value={important} onChange={setImportant} />
      <Text size="sm" weight="500">
        {t('Send to')}
      </Text>
      <Chips
        value={audience}
        onChange={setAudience}
        options={[
          { value: 'ALL', label: t('All staff') },
          { value: 'PEOPLE', label: picked.length ? t('Chosen people ({{n}})', { n: picked.length }) : t('Chosen people') },
        ]}
      />
      {audience === 'PEOPLE' && (
        <View style={{ gap: SPACE.sm }}>
          <SearchInput value={q} onChangeText={setQ} placeholder={t('Search staff')} accessibilityLabel={t('Search staff')} />
          {staff.isPending && <ActivityIndicator />}
          <View style={styles.wrap}>
            {shown.map((p) => {
              const on = picked.includes(p.objectId);
              return (
                <Pressable
                  key={p.objectId}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  onPress={() => setPicked((s) => (on ? s.filter((x) => x !== p.objectId) : [...s, p.objectId]))}
                  style={[styles.toggle, { borderColor: on ? c.primary : c.border, backgroundColor: on ? `${c.primary}1f` : 'transparent' }]}
                >
                  <Text size="xs" weight="600" style={{ color: on ? c.primary : c.foreground }}>
                    {on ? '✓ ' : ''}
                    {p.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}
      <Text size="sm" weight="500">
        {t('Show for')}
      </Text>
      <Chips
        value={until}
        onChange={setUntil}
        options={[
          { value: '1', label: t('1 day') },
          { value: '7', label: t('7 days') },
          { value: '30', label: t('30 days') },
          { value: 'none', label: t('Until deleted') },
        ]}
      />
      <Text size="xs" tone="muted">
        {t('Staff with the Tracker app get it on their phone within a few minutes while tracking is on. To send to branches, use the web app.')}
      </Text>
      {save.isError && <ErrorBanner message={errorMessage(save.error)} />}
      {problem && (title || body) ? (
        <Text size="xs" tone="muted">
          {t(problem)}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', gap: SPACE.sm }}>
        <Button title={t('Cancel')} variant="ghost" onPress={onDone} style={{ flex: 1 }} />
        <Button title={t('Send notice')} icon={CheckIcon} disabled={!!problem} loading={save.isPending} onPress={() => save.mutate()} style={{ flex: 1 }} />
      </View>
    </Card>
  );
}

/** Notices to staff (shown in the Tracker app): the list with how many have seen each, write a new one, delete. */
export default function StaffNoticesScreen() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { can } = useAuth();
  const [writing, setWriting] = useState(false);
  const list = useQuery({ queryKey: ['staff-notices'], queryFn: ({ signal }) => api.get<StaffNoticeDto[]>('/attendance/notices', undefined, signal) });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/attendance/notices/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['staff-notices'] }),
  });
  const now = Date.now();
  const confirmDelete = (n: StaffNoticeDto) =>
    Alert.alert(t('Delete this notice?'), n.title, [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Delete'), style: 'destructive', onPress: () => remove.mutate(n.id) },
    ]);

  return (
    <FlatList
      data={list.data ?? []}
      keyExtractor={(n) => n.id}
      contentContainerStyle={{ padding: SPACE.lg, gap: SPACE.sm, flexGrow: 1 }}
      refreshControl={<RefreshControl refreshing={list.isRefetching} onRefresh={() => void list.refetch()} />}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View style={{ gap: SPACE.sm, marginBottom: SPACE.xs }}>
          {can('attendance', 'edit') && (writing ? <NewNotice onDone={() => setWriting(false)} /> : <Button title={t('New notice')} icon={PlusIcon} onPress={() => setWriting(true)} />)}
          {(list.isError || remove.isError) && <ErrorBanner message={errorMessage(list.error ?? remove.error)} onRetry={() => void list.refetch()} />}
        </View>
      }
      renderItem={({ item: n }) => {
        const ended = n.endsAt !== null && Date.parse(n.endsAt) < now;
        return (
          <Card style={{ gap: 6, opacity: ended ? 0.6 : 1 }}>
            <View style={styles.row}>
              {n.important && <BellRingIcon size={16} color="#d97706" />}
              <Text weight="600" style={{ flex: 1 }} numberOfLines={2}>
                {n.title}
              </Text>
              <Pill label={ended ? t('Ended') : t('Showing')} color={ended ? '#64748b' : '#059669'} />
            </View>
            <Text size="sm" numberOfLines={4}>
              {n.body}
            </Text>
            <Text size="xs" tone="muted">
              {[
                n.audience === 'ALL' ? t('All staff') : n.audience === 'BRANCHES' ? t('{{n}} branches', { n: n.branchIds.length }) : t('{{n}} people', { n: n.objectIds.length }),
                t('Seen by {{seen}} of {{all}}', { seen: n.seen, all: n.recipients }),
                n.endsAt ? t('until {{d}}', { d: new Date(n.endsAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) }) : t('until deleted'),
                n.createdBy,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {can('attendance', 'edit') && (
              <Button title={t('Delete')} icon={Trash2Icon} variant="ghost" onPress={() => confirmDelete(n)} style={{ alignSelf: 'flex-start' }} />
            )}
          </Card>
        );
      }}
      ListEmptyComponent={
        list.isPending ? <ActivityIndicator style={{ margin: SPACE.xl }} /> : <EmptyState icon={MegaphoneIcon} title={t('No notices yet')} description={t('Notices appear on staff phones in the VeeTrax Tracker app.')} />
      }
    />
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  toggle: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
});
