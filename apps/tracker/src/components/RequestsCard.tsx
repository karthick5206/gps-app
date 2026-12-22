import { router, useFocusEffect } from 'expo-router';
import { CalendarClock, CalendarMinus, Clock3, House } from 'lucide-react-native';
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
  if (r.kind === 'PERMISSION' && r.fromMin !== null && r.toMin !== null) return { what, when: `${days} ${clock(r.fromMin)}–${clock(r.toMin)}` };
  if (r.half) return { what, when: `${days} · ${r.half === 'FIRST' ? S.firstHalf : S.secondHalf}` };
  return { what, when: `${days} · ${S.daysCount(r.days)}` };
}

/**
 * Leave, work from home and permission (Attendance tab): buttons to ask, the leave left this year, and the latest
 * requests with their status. A waiting request (or an approved one not started yet) can be taken back with a tap.
 * Hidden on servers without requests and when the company allows none of them.
 */
export function RequestsCard() {
  const c = useColors();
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

  if (!data?.enabled || (!data.leaveOn && !data.wfhOn && !data.permissionOn)) return null;

  const cancel = (r: PhoneRequest) => {
    const canCancel = r.status === 'PENDING' || (r.status === 'APPROVED' && r.fromDay > data.today);
    if (!canCancel) return;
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
              if (token) setData(await api.cancelRequest(token, r.id));
            } catch (e) {
              Alert.alert(S.requestsTitle, message(e));
            }
          })(),
      },
    ]);
  };

  const open = (kind: RequestKind) => router.push({ pathname: '/request', params: { kind } });
  const buttons: { kind: RequestKind; label: string; icon: typeof CalendarMinus; on: boolean }[] = [
    { kind: 'LEAVE', label: S.askLeave, icon: CalendarMinus, on: data.leaveOn },
    { kind: 'WFH', label: S.askWfh, icon: House, on: data.wfhOn },
    { kind: 'PERMISSION', label: S.askPermission, icon: Clock3, on: data.permissionOn },
  ];
  const limited = data.leaveTypes.filter((t) => t.left !== null);
  // Waiting first, then the newest.
  const shown = [...data.requests].sort((a, b) => Number(b.status === 'PENDING') - Number(a.status === 'PENDING') || b.createdAt.localeCompare(a.createdAt)).slice(0, 6);

  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <View style={[styles.icon, { backgroundColor: c.primarySoft }]}>
          <CalendarClock color={c.primary} size={20} />
        </View>
        <Title>{S.requestsTitle}</Title>
      </View>

      <View style={styles.buttons}>
        {buttons
          .filter((b) => b.on)
          .map(({ kind, label, icon: Icon }) => (
            <Pressable key={kind} accessibilityRole="button" onPress={() => open(kind)} style={({ pressed }) => [styles.ask, { borderColor: c.primary, backgroundColor: pressed ? c.primarySoft : c.card }]}>
              <Icon color={c.primary} size={20} />
              <Text style={[styles.askText, { color: c.primary }]} numberOfLines={2}>
                {label}
              </Text>
            </Pressable>
          ))}
      </View>

      {limited.length ? (
        <View style={styles.chips}>
          {limited.map((t) => (
            <Chip key={t.id} label={S.leaveLeft(t.code, t.left!)} tone={t.left! > 0 ? 'primary' : 'idle'} />
          ))}
        </View>
      ) : null}

      <Text style={[styles.sub, { color: c.muted }]}>{S.myRequests}</Text>
      {shown.length ? (
        shown.map((r) => {
          const { what, when } = describeRequest(r);
          const canCancel = r.status === 'PENDING' || (r.status === 'APPROVED' && r.fromDay > data.today);
          return (
            <Pressable key={r.id} accessibilityRole={canCancel ? 'button' : undefined} onPress={() => cancel(r)} disabled={!canCancel} style={[styles.row, { borderTopColor: c.divider }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.what, { color: c.text }]}>{what}</Text>
                <Text style={[styles.when, { color: c.muted }]}>{when}</Text>
                {r.decisionNote ? <Text style={[styles.when, { color: c.muted }]}>{r.decisionNote}</Text> : null}
              </View>
              <Chip label={S.requestStatus[r.status]} tone={TONE[r.status]} />
            </Pressable>
          );
        })
      ) : (
        <Body muted>{S.noRequests}</Body>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  buttons: { flexDirection: 'row', gap: 8 },
  ask: { flex: 1, minHeight: 64, borderWidth: 1.5, borderRadius: 12, alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 6, paddingVertical: 8 },
  askText: { fontSize: 13, fontWeight: '700', textAlign: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  sub: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, paddingTop: 10 },
  what: { fontSize: 15, fontWeight: '700' },
  when: { fontSize: 13 },
});
