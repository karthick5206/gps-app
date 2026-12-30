import { router, useFocusEffect } from 'expo-router';
import { Briefcase, CalendarMinus, ChevronRight, Clock3, Ellipsis, House, ListChecks, PencilLine, Plane } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Alert, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError, type PhoneRequest, type PhoneRequests, type RequestKind } from '@/lib/api';
import { getToken } from '@/lib/state';
import { S, serverText } from '@/lib/strings';
import { useColors } from '@/lib/theme';
import { Card, Chip, Title, type Tone } from './ui';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const clock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const TONE: Record<PhoneRequest['status'], Tone> = { PENDING: 'warn', APPROVED: 'success', REJECTED: 'danger', CANCELLED: 'idle' };
const message = (e: unknown) => (e instanceof ApiError ? serverText(e.message) : e instanceof Error ? e.message : String(e));

/** "Casual leave", "23–24 Dec · 2 days" / "23 Dec · first half" / "23 Dec 10:00–12:00". */
export function describeRequest(r: PhoneRequest): { what: string; when: string } {
  const what = r.kind === 'LEAVE' ? (r.leaveTypeName ?? S.requestKind.LEAVE) : S.requestKind[r.kind];
  const days = r.fromDay === r.toDay ? dayLabel(r.fromDay) : `${dayLabel(r.fromDay)} – ${dayLabel(r.toDay)}`;
  if (r.fromMin !== null && r.toMin !== null) return { what, when: `${days} ${clock(r.fromMin)}–${clock(r.toMin)}` };
  if (r.half) return { what, when: `${days} · ${r.half === 'FIRST' ? S.firstHalf : S.secondHalf}` };
  return { what, when: `${days} · ${S.daysCount(r.days)}` };
}

export const canCancelRequest = (r: PhoneRequest, today: string) => r.status === 'PENDING' || (r.status === 'APPROVED' && r.fromDay > today);

/** Asks whether to take a request back, then does it; returns the new list (or null). */
export function confirmCancel(r: PhoneRequest, onDone: (next: PhoneRequests) => void) {
  const { what, when } = describeRequest(r);
  Alert.alert(S.cancelRequestTitle, `${what}\n${when}`, [
    { text: S.keepRequest, style: 'cancel' },
    {
      text: S.cancelRequestYes,
      style: 'destructive',
      onPress: () =>
        void (async () => {
          try {
            const token = await getToken();
            if (token) onDone(await api.cancelRequest(token, r.id));
          } catch (e) {
            Alert.alert(S.requestsTitle, message(e));
          }
        })(),
    },
  ]);
}

const shortDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '');

/** Sent → Manager → Done, like a parcel tracker: where the request is now. */
function RequestSteps({ r }: { r: PhoneRequest }) {
  const c = useColors();
  if (r.status === 'CANCELLED') return null;
  const decided = r.status !== 'PENDING';
  const ok = r.status === 'APPROVED';
  const steps: { label: string; sub: string; done: boolean; bad?: boolean }[] = [
    { label: S.stepSent, sub: shortDate(r.createdAt), done: true },
    { label: decided ? (ok ? S.requestStatus.APPROVED : S.requestStatus.REJECTED) : S.stepManager, sub: decided ? shortDate(r.decidedAt) : S.stepWaiting, done: decided, bad: decided && !ok },
    { label: S.stepDone, sub: '', done: ok },
  ];
  return (
    <View style={styles.steps}>
      {steps.map((st, i) => {
        const color = st.bad ? c.danger : st.done ? c.success : c.border;
        return (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', flex: i < 2 ? 1 : 0 }}>
            <View style={{ alignItems: 'center', minWidth: 54 }}>
              <View style={[styles.stepDot, { backgroundColor: st.done || st.bad ? color : 'transparent', borderColor: color }]} />
              <Text style={{ color: st.done || st.bad ? c.text : c.muted, fontSize: 11, fontWeight: '700' }} numberOfLines={1}>{st.label}</Text>
              {st.sub ? <Text style={{ color: c.muted, fontSize: 10 }} numberOfLines={1}>{st.sub}</Text> : null}
            </View>
            {i < 2 ? <View style={{ flex: 1, height: 2, backgroundColor: steps[i + 1].done || steps[i + 1].bad ? color : c.border, marginBottom: 22 }} /> : null}
          </View>
        );
      })}
    </View>
  );
}

/** One request: what, when, the admin's note and its status. */
export function RequestRow({ r, today, onChange }: { r: PhoneRequest; today: string; onChange: (next: PhoneRequests) => void }) {
  const c = useColors();
  const { what, when } = describeRequest(r);
  const canCancel = canCancelRequest(r, today);
  return (
    <View style={[styles.row, { borderTopColor: c.divider }]}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.what, { color: c.text }]}>{what}</Text>
        <Text style={[styles.when, { color: c.muted }]}>{when}</Text>
        <RequestSteps r={r} />
        {r.decisionNote ? <Text style={[styles.when, { color: c.muted }]}>{S.adminNote(r.decisionNote)}</Text> : null}
        {canCancel ? (
          <Pressable accessibilityRole="button" onPress={() => confirmCancel(r, onChange)} hitSlop={6} style={[styles.cancel, { borderColor: c.border }]}>
            <Text style={{ color: c.danger, fontWeight: '700', fontSize: 14 }}>{S.cancelRequestYes}</Text>
          </Pressable>
        ) : null}
      </View>
      <Chip label={S.requestStatus[r.status]} tone={TONE[r.status]} />
    </View>
  );
}

/** The company's request settings and this person's requests, loaded whenever the tab gets focus. */
function useRequests() {
  const [data, setData] = useState<PhoneRequests | null>(null);
  const load = useCallback(async () => {
    const token = await getToken();
    if (!token) return;
    const next = await api.requests(token).catch(() => null);
    if (next) setData(next);
  }, []);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  return data;
}

/**
 * Requests on the Attendance tab: one row of big buttons (leave, work from home, permission and "More", which opens a
 * sheet with on duty, on tour, fixing a day and My requests), then an amber strip when a request is waiting. Hidden on
 * servers without requests and when the company allows none of them.
 */
export function RequestsCard() {
  const c = useColors();
  const data = useRequests();
  const [sheet, setSheet] = useState(false);

  if (!data?.enabled) return null;
  const open = (kind: RequestKind) => {
    setSheet(false);
    router.push({ pathname: '/request', params: { kind } });
  };
  const main: { kind: RequestKind; label: string; icon: typeof CalendarMinus; on: boolean }[] = [
    { kind: 'LEAVE', label: S.requestKind.LEAVE, icon: CalendarMinus, on: data.leaveOn },
    { kind: 'WFH', label: S.requestKind.WFH, icon: House, on: data.wfhOn },
    { kind: 'PERMISSION', label: S.requestKind.PERMISSION, icon: Clock3, on: data.permissionOn },
  ];
  const extra: (typeof main[number] & { kind: 'ON_DUTY' | 'TOUR' | 'CORRECTION' })[] = [
    { kind: 'ON_DUTY', label: S.askOnDuty, icon: Briefcase, on: !!data.onDutyOn },
    { kind: 'TOUR', label: S.askTour, icon: Plane, on: !!data.tourOn },
    { kind: 'CORRECTION', label: S.askCorrection, icon: PencilLine, on: !!data.correctionOn },
  ];
  const shownMain = main.filter((b) => b.on);
  const shownExtra = extra.filter((b) => b.on);
  if (!shownMain.length && !shownExtra.length) return null;
  const pending = data.requests.filter((r) => r.status === 'PENDING').sort((a, b) => a.fromDay.localeCompare(b.fromDay));
  const first = pending[0];

  const tile = (key: string, label: string, Icon: typeof CalendarMinus, onPress: () => void) => (
    <Pressable key={key} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.ask, { borderColor: c.border, backgroundColor: pressed ? c.primarySoft : c.card }]}>
      <View style={[styles.askIcon, { backgroundColor: c.primarySoft }]}>
        <Icon color={c.primary} size={20} />
      </View>
      <Text style={[styles.askText, { color: c.text }]} numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );
  const sheetRow = (key: string, Icon: typeof CalendarMinus, title: string, hint: string, onPress: () => void) => (
    <Pressable key={key} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.sheetRow, { borderBottomColor: c.divider, opacity: pressed ? 0.7 : 1 }]}>
      <View style={[styles.askIcon, { backgroundColor: c.primarySoft }]}>
        <Icon color={c.primary} size={20} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.what, { color: c.text }]}>{title}</Text>
        <Text style={[styles.when, { color: c.muted }]}>{hint}</Text>
      </View>
      <ChevronRight color={c.muted} size={20} />
    </Pressable>
  );

  return (
    <>
      <View style={styles.buttons}>
        {shownMain.map((b) => tile(b.kind, b.label, b.icon, () => open(b.kind)))}
        {tile('MORE', S.moreActions, Ellipsis, () => setSheet(true))}
      </View>

      {first ? (
        <Pressable accessibilityRole="button" onPress={() => router.push('/requests')} style={({ pressed }) => [styles.waiting, { opacity: pressed ? 0.8 : 1 }]}>
          <View style={styles.waitDot} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.what, { color: '#0F172A' }]} numberOfLines={1}>
              {(() => {
                const d = describeRequest(first);
                return `${d.what} · ${d.when}`;
              })()}
            </Text>
            <Text style={[styles.when, { color: '#92400E' }]}>{pending.length > 1 ? `${S.waitingApproval} · ${S.moreWaiting(pending.length - 1)}` : S.waitingApproval}</Text>
          </View>
          <Text style={{ color: c.primary, fontWeight: '700', fontSize: 14 }}>{S.seeAll}</Text>
        </Pressable>
      ) : null}

      <Modal visible={sheet} transparent animationType="slide" onRequestClose={() => setSheet(false)}>
        <Pressable accessibilityRole="button" accessibilityLabel={S.moreRequestsTitle} style={styles.backdrop} onPress={() => setSheet(false)} />
        <View style={[styles.sheet, { backgroundColor: c.card }]}>
          <View style={[styles.grab, { backgroundColor: c.border }]} />
          <Title>{S.moreRequestsTitle}</Title>
          {shownExtra.map((b) => sheetRow(b.kind, b.icon, b.label, S.moreHint[b.kind], () => open(b.kind)))}
          {sheetRow('ALL', ListChecks, S.myRequests, S.moreHint.ALL, () => {
            setSheet(false);
            router.push('/requests');
          })}
        </View>
      </Modal>
    </>
  );
}

/** Leave left this year in one compact row; types with nothing to take (0 of 0) are left out. Hidden when leave is off. */
export function LeaveLeftCard() {
  const c = useColors();
  const data = useRequests();
  if (!data?.enabled || !data.leaveOn) return null;
  const items = data.leaveTypes
    .map((t) => ({ t, perYear: data.balances.find((b) => b.leaveTypeId === t.id)?.perYear ?? t.daysPerYear }))
    .filter(({ t, perYear }) => t.left !== null && !(t.left === 0 && !perYear));
  if (!items.length) return null;
  return (
    <Card style={{ gap: 8 }}>
      <Text style={[styles.small, { color: c.muted }]}>{S.leaveLeftShort}</Text>
      <View style={styles.chips}>
        {items.map(({ t, perYear }) => (
          <View key={t.id} style={[styles.chip, { backgroundColor: c.primarySoft }]} accessible accessibilityLabel={`${t.name}: ${t.left}${perYear !== null ? ` / ${perYear}` : ''}`}>
            <Text style={[styles.chipN, { color: t.left! > 0 ? c.primary : c.muted }]}>{t.left}</Text>
            <Text style={[styles.chipL, { color: c.muted }]} numberOfLines={1}>
              {S.leaveOfTotal(t.code, perYear)}
            </Text>
          </View>
        ))}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  steps: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 6, marginBottom: 2 },
  stepDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, marginBottom: 3 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  buttons: { flexDirection: 'row', gap: 8 },
  ask: { flex: 1, minHeight: 88, borderWidth: 1, borderRadius: 14, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 4, paddingVertical: 10 },
  askIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  askText: { fontSize: 13, fontWeight: '700', textAlign: 'center', lineHeight: 16 },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: '#FCD34D', backgroundColor: '#FFFBEB', borderRadius: 14, padding: 12, minHeight: 56 },
  waitDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#D97706' },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.5)' },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 28, gap: 4 },
  grab: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: 8 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1, minHeight: 60 },
  small: { fontSize: 13, fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexGrow: 1, flexBasis: '28%', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, alignItems: 'center' },
  chipN: { fontSize: 18, fontWeight: '800', fontVariant: ['tabular-nums'] },
  chipL: { fontSize: 12 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderTopWidth: 1, paddingTop: 10 },
  what: { fontSize: 15, fontWeight: '700' },
  when: { fontSize: 13 },
  cancel: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, minHeight: 40, justifyContent: 'center', marginTop: 6 },
});
