import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DEFAULT_LEAVE_TYPES, REQUEST_KIND_LABELS, type AttendanceDayDto, type AttendanceRequestDto, type AttendanceRequestKind, type AttendanceSettingsDto } from '@veetracer/shared';
import { router } from 'expo-router';
import { CheckIcon } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { ChoiceField } from '@/components/form';
import { DateField, fromYmd, TimeField } from '@/components/pickers';
import { Button, Chips, ErrorBanner, Field, Text } from '@/components/ui';
import { addDays, localToday } from '@/features/attendance/attendance-format';
import { api, errorMessage } from '@/lib/api';
import { SPACE } from '@/lib/theme';

type Half = 'WHOLE' | 'FIRST' | 'SECOND';
/** Kinds an admin adds on the phone. Attendance corrections are fixed on the day screen instead. */
const KINDS: AttendanceRequestKind[] = ['LEAVE', 'WFH', 'PERMISSION', 'ON_DUTY', 'TOUR'];

/**
 * Leave / work from home / permission / on duty / on tour entered by the admin for a staff member (someone who called in
 * sick or has no Tracker app). Approved at once (POST /attendance/requests), the same as "Add for staff" on the web.
 */
export default function AttendanceAddScreen() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const today = localToday();
  const [objectId, setObjectId] = useState<string | null>(null);
  const [kind, setKind] = useState<AttendanceRequestKind>('LEAVE');
  const [leaveTypeId, setLeaveTypeId] = useState<string | null>(null);
  const [fromDay, setFromDay] = useState(today);
  const [toDay, setToDay] = useState(today);
  const [half, setHalf] = useState<Half>('WHOLE');
  const [fromMin, setFromMin] = useState(14 * 60);
  const [toMin, setToMin] = useState(16 * 60);
  const [reason, setReason] = useState('');

  const staff = useQuery({ queryKey: ['attendance', today], queryFn: ({ signal }) => api.get<AttendanceDayDto>('/attendance', { day: today }, signal) });
  const settings = useQuery({ queryKey: ['attendance-settings'], queryFn: ({ signal }) => api.get<AttendanceSettingsDto>('/attendance/settings', undefined, signal), retry: false });
  const people = useMemo(
    () =>
      [...new Map((staff.data?.rows ?? []).map((r) => [r.objectId, r])).values()]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((r) => ({ value: r.objectId, label: [r.name, r.branch].filter(Boolean).join(' · ') })),
    [staff.data],
  );
  const leaveTypes = (settings.data?.requests?.leaveTypes ?? DEFAULT_LEAVE_TYPES).filter((x) => x.active);
  const leaveType = leaveTypes.find((x) => x.id === leaveTypeId) ?? null;
  const multiDay = kind === 'LEAVE' || kind === 'WFH' || kind === 'TOUR';
  const timed = kind === 'PERMISSION' || kind === 'ON_DUTY';
  const canHalf = kind === 'LEAVE' && !!leaveType?.halfDayAllowed && fromDay === toDay;

  const save = useMutation({
    mutationFn: () =>
      api.post<AttendanceRequestDto>('/attendance/requests', {
        objectId,
        kind,
        leaveTypeId: kind === 'LEAVE' ? leaveTypeId : null,
        fromDay,
        toDay: multiDay ? toDay : fromDay,
        half: canHalf && half !== 'WHOLE' ? half : null,
        fromMin: timed ? fromMin : null,
        toMin: timed ? toMin : null,
        reason: reason.trim() || null,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['attendance-requests'] });
      void qc.invalidateQueries({ queryKey: ['leave-balances'] });
      void qc.invalidateQueries({ queryKey: ['attendance'] });
      void qc.invalidateQueries({ queryKey: ['attendance-sheet'] });
      router.back();
    },
  });
  const missing = !objectId ? t('Choose a staff member') : kind === 'LEAVE' && !leaveTypeId ? t('Choose the leave type') : timed && toMin <= fromMin ? t('The end must be after the start') : null;

  return (
    <ScrollView contentContainerStyle={{ padding: SPACE.lg, gap: SPACE.md, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
      <Text size="sm" tone="muted">
        {t('For staff who called in or have no Tracker app. What you add here is approved at once.')}
      </Text>
      <ChoiceField label={t('Staff member')} value={objectId} options={people} onChange={setObjectId} allowEmpty={false} emptyLabel={t('Choose…')} />
      <Text size="sm" weight="500">
        {t('What')}
      </Text>
      <Chips value={kind} onChange={setKind} options={KINDS.map((k) => ({ value: k, label: t(REQUEST_KIND_LABELS[k]) }))} />
      {kind === 'LEAVE' && (
        <ChoiceField
          label={t('Leave type')}
          value={leaveTypeId}
          options={leaveTypes.map((x) => ({ value: x.id, label: `${x.name} (${x.code})` }))}
          onChange={setLeaveTypeId}
          allowEmpty={false}
          emptyLabel={t('Choose…')}
        />
      )}
      <View style={{ flexDirection: 'row', gap: SPACE.sm }}>
        <DateField
          label={multiDay ? t('From') : t('Date')}
          value={fromDay}
          minimumDate={fromYmd(addDays(today, -92))}
          onChange={(v) => {
            setFromDay(v);
            if (toDay < v) setToDay(v);
          }}
        />
        {multiDay && <DateField label={t('To')} value={toDay} minimumDate={fromYmd(fromDay)} onChange={setToDay} />}
      </View>
      {canHalf && (
        <Chips
          value={half}
          onChange={setHalf}
          options={[
            { value: 'WHOLE', label: t('Whole day') },
            { value: 'FIRST', label: t('First half') },
            { value: 'SECOND', label: t('Second half') },
          ]}
        />
      )}
      {timed && (
        <View style={{ flexDirection: 'row', gap: SPACE.sm }}>
          <TimeField label={t('From')} value={fromMin} onChange={setFromMin} />
          <TimeField label={t('To')} value={toMin} onChange={setToMin} />
        </View>
      )}
      <Field label={t('Reason (optional)')} value={reason} onChangeText={setReason} maxLength={300} placeholder={t('e.g. Called in sick')} />
      {(staff.isError || save.isError) && <ErrorBanner message={errorMessage(save.error ?? staff.error)} />}
      {missing && (
        <Text size="xs" tone="muted">
          {missing}
        </Text>
      )}
      <Button title={t('Add and approve')} icon={CheckIcon} disabled={!!missing} loading={save.isPending} onPress={() => save.mutate()} />
    </ScrollView>
  );
}
