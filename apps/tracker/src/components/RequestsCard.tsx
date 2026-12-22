import { router, useFocusEffect } from 'expo-router';
import { Briefcase, CalendarMinus, Clock3, House, PencilLine, Plane } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError, type PhoneRequest, type PhoneRequests, type RequestKind } from '@/lib/api';
import { getToken } from '@/lib/state';
import { S, serverText } from '@/lib/strings';
import { useColors } from '@/lib/theme';
import { Body, Card, Chip, Title, type Tone } from './ui';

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

/**
 * Requests on the Attendance tab: big buttons to ask (leave, work from home, permission; on duty, on tour and fixing a
 * day under "More"), the leave left this year as tiles, and the latest two requests with "See all". Hidden on servers
 * without requests and when the company allows none of them.
 */
export function RequestsCard() {
  const c = useColors();
  const [data, setData] = useState<PhoneRequests | null>(null);
  const [more, setMore] = useState(false);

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

  if (!data?.enabled) return null;
  const open = (kind: RequestKind) => router.push({ pathname: '/request', params: { kind } });
  const main: { kind: RequestKind; label: string; icon: typeof CalendarMinus; on: boolean }[] = [
    { kind: 'LEAVE', label: S.askLeave, icon: CalendarMinus, on: data.leaveOn },
    { kind: 'WFH', label: S.askWfh, icon: House, on: data.wfhOn },
    { kind: 'PERMISSION', label: S.askPermission, icon: Clock3, on: data.permissionOn },
  ];
  const extra: typeof main = [
    { kind: 'ON_DUTY', label: S.askOnDuty, icon: Briefcase, on: !!data.onDutyOn },
    { kind: 'TOUR', label: S.askTour, icon: Plane, on: !!data.tourOn },
    { kind: 'CORRECTION', label: S.askCorrection, icon: PencilLine, on: !!data.correctionOn },
  ];
  const shownMain = main.filter((b) => b.on);
  const shownExtra = extra.filter((b) => b.on);
  if (!shownMain.length && !shownExtra.length) return null;
  // With few main buttons the others fit on the first row; else they wait behind "More".
  const firstRow = shownMain.length + shownExtra.length <= 3 ? [...shownMain, ...shownExtra] : shownMain;
  const second = firstRow.length === shownMain.length + shownExtra.length ? [] : shownExtra;
  const limited = data.leaveOn ? data.leaveTypes.filter((t) => t.left !== null).slice(0, 6) : [];
  // Waiting first, then the newest.
  const latest = [...data.requests].sort((a, b) => Number(b.status === 'PENDING') - Number(a.status === 'PENDING') || b.createdAt.localeCompare(a.createdAt)).slice(0, 2);

  const button = ({ kind, label, icon: Icon }: (typeof main)[number]) => (
    <Pressable key={kind} accessibilityRole="button" onPress={() => open(kind)} style={({ pressed }) => [styles.ask, { borderColor: c.border, backgroundColor: pressed ? c.primarySoft : c.card }]}>
      <Icon color={c.primary} size={24} />
      <Text style={[styles.askText, { color: c.text }]} numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );

  return (
    <>
      <View style={styles.buttons}>{firstRow.map(button)}</View>
      {second.length ? (
        more ? (
          <View style={styles.buttons}>{second.map(button)}</View>
        ) : (
          <Pressable accessibilityRole="button" onPress={() => setMore(true)} style={[styles.more, { borderColor: c.border, backgroundColor: c.card }]}>
            <Text style={{ color: c.primary, fontWeight: '700', fontSize: 14 }}>{`${S.moreActions}: ${second.map((b) => b.label).join(' · ')}`}</Text>
          </Pressable>
        )
      ) : null}

      {limited.length ? (
        <Card style={{ gap: 10 }}>
          <Title>{S.leaveLeftTitle}</Title>
          <View style={styles.tiles}>
            {limited.map((t) => {
              const perYear = data.balances.find((b) => b.leaveTypeId === t.id)?.perYear ?? t.daysPerYear;
              return (
                <View key={t.id} style={[styles.tile, { backgroundColor: c.primarySoft }]}>
                  <Text style={[styles.tileN, { color: t.left! > 0 ? c.primary : c.muted }]}>{t.left}</Text>
                  <Text style={[styles.tileL, { color: c.muted }]} numberOfLines={1}>
                    {S.leaveOfTotal(t.code, perYear)}
                  </Text>
                </View>
              );
            })}
          </View>
        </Card>
      ) : null}

      <Card style={{ gap: 10 }}>
        <View style={styles.head}>
          <Title>{S.myRequests}</Title>
          <View style={{ flex: 1 }} />
          {data.requests.length ? (
            <Pressable accessibilityRole="button" onPress={() => router.push('/requests')} hitSlop={8}>
              <Text style={{ color: c.primary, fontWeight: '700', fontSize: 14 }}>{S.seeAll}</Text>
            </Pressable>
          ) : null}
        </View>
        {latest.length ? latest.map((r) => <RequestRow key={r.id} r={r} today={data.today} onChange={setData} />) : <Body muted>{S.noRequests}</Body>}
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  buttons: { flexDirection: 'row', gap: 8 },
  ask: { flex: 1, minHeight: 84, borderWidth: 1, borderRadius: 14, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 6, paddingVertical: 10 },
  askText: { fontSize: 13, fontWeight: '700', textAlign: 'center' },
  more: { minHeight: 44, borderWidth: 1, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { flexGrow: 1, flexBasis: '30%', borderRadius: 10, padding: 10, gap: 2 },
  tileN: { fontSize: 20, fontWeight: '800', fontVariant: ['tabular-nums'] },
  tileL: { fontSize: 12 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderTopWidth: 1, paddingTop: 10 },
  what: { fontSize: 15, fontWeight: '700' },
  when: { fontSize: 13 },
  cancel: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, minHeight: 40, justifyContent: 'center', marginTop: 6 },
});
