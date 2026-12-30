import { router, Stack, useLocalSearchParams } from 'expo-router';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Body, Button, Card } from '@/components/ui';
import { api, ApiError, type PhoneRequests, type RequestKind } from '@/lib/api';
import { getToken } from '@/lib/state';
import { S, serverText } from '@/lib/strings';
import { useColors } from '@/lib/theme';

const DAY_MS = 86_400_000;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const showDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const clock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const message = (e: unknown) => (e instanceof ApiError ? serverText(e.message) : e instanceof Error ? e.message : String(e));

/** ‹ value › with big touch targets: dates a day at a time, times 15 minutes at a time. */
function Stepper({ label, value, onPrev, onNext, prevOff, nextOff }: { label: string; value: string; onPrev: () => void; onNext: () => void; prevOff?: boolean; nextOff?: boolean }) {
  const c = useColors();
  return (
    <View style={{ gap: 6 }}>
      <Text style={[styles.label, { color: c.muted }]}>{label}</Text>
      <View style={[styles.stepper, { borderColor: c.border, backgroundColor: c.input }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={`${label} −`} onPress={onPrev} disabled={prevOff} hitSlop={6} style={[styles.step, prevOff && { opacity: 0.3 }]}>
          <ChevronLeft color={c.text} size={24} />
        </Pressable>
        <Text style={[styles.value, { color: c.text }]}>{value}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={`${label} +`} onPress={onNext} disabled={nextOff} hitSlop={6} style={[styles.step, nextOff && { opacity: 0.3 }]}>
          <ChevronRight color={c.text} size={24} />
        </Pressable>
      </View>
    </View>
  );
}

function Choice({ options, value, onChange }: { options: { value: string; label: string; sub?: string }[]; value: string; onChange: (v: string) => void }) {
  const c = useColors();
  return (
    <View style={styles.choices}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => onChange(o.value)} style={[styles.choice, { borderColor: on ? c.primary : c.border, backgroundColor: on ? c.primarySoft : c.card }]}>
            <Text style={[styles.choiceText, { color: on ? c.primary : c.text }]}>{o.label}</Text>
            {o.sub ? <Text style={[styles.choiceSub, { color: c.muted }]}>{o.sub}</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** Ask for leave, work from home or permission (opened from the Requests card with ?kind=). */
export default function RequestScreen() {
  const c = useColors();
  // From a calendar day (Ask for correction): ?day=YYYY-MM-DD&inMin=&outMin= fill the form.
  const { kind: kindParam, day: dayParam, inMin, outMin } = useLocalSearchParams<{ kind?: string; day?: string; inMin?: string; outMin?: string }>();
  const presetDay = dayParam && /^\d{4}-\d{2}-\d{2}$/.test(dayParam) ? dayParam : null;
  const presetMin = (v: string | undefined) => (v && /^\d{1,4}$/.test(v) && Number(v) < 1440 ? Number(v) : null);
  const kind: RequestKind = (['WFH', 'PERMISSION', 'ON_DUTY', 'TOUR', 'CORRECTION'] as const).find((k) => k === kindParam) ?? 'LEAVE';
  // One day with a time range (permission, on duty, a correction) or a range of days (leave, work from home, tour).
  const timed = kind === 'PERMISSION' || kind === 'ON_DUTY' || kind === 'CORRECTION';
  const [info, setInfo] = useState<PhoneRequests | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [typeId, setTypeId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [half, setHalf] = useState<'NONE' | 'FIRST' | 'SECOND'>('NONE');
  const [fromMin, setFromMin] = useState(presetMin(inMin) ?? (kind === 'CORRECTION' ? 9 * 60 + 30 : 10 * 60));
  const [toMin, setToMin] = useState(presetMin(outMin) ?? (kind === 'CORRECTION' ? 18 * 60 + 30 : 12 * 60));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const token = await getToken();
        if (!token) return;
        const r = await api.requests(token);
        setInfo(r);
        setFrom(presetDay && presetDay <= r.today ? presetDay : r.today);
        setTo(presetDay && presetDay <= r.today ? presetDay : r.today);
        setTypeId(r.leaveTypes.find((t) => t.left === null || t.left > 0)?.id ?? r.leaveTypes[0]?.id ?? '');
      } catch (e) {
        setFailed(message(e));
      }
    })();
  }, []);

  const title = { LEAVE: S.requestLeaveTitle, WFH: S.requestWfhTitle, PERMISSION: S.requestPermissionTitle, ON_DUTY: S.requestOnDutyTitle, TOUR: S.requestTourTitle, CORRECTION: S.requestCorrectionTitle }[kind];
  if (!info) {
    return (
      <View style={[styles.center, { backgroundColor: c.background }]}>
        <Stack.Screen options={{ title }} />
        {failed ? <Body muted>{failed}</Body> : <ActivityIndicator color={c.primary} />}
      </View>
    );
  }

  const type = info.leaveTypes.find((t) => t.id === typeId);
  const earliest = addDays(info.today, -(kind === 'WFH' ? 0 : info.backDays));
  const latest = kind === 'CORRECTION' ? info.today : addDays(info.today, 365);
  const oneDay = timed || from === to;
  const maxLen = kind === 'PERMISSION' ? info.permissionMaxMin : 1440;
  const span = timed ? 1 : Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
  const hint =
    kind === 'PERMISSION'
      ? `${S.permissionHint(info.permissionMaxMin, info.permissionMaxPerMonth)} ${S.backDaysHint(info.backDays)}`
      : kind === 'WFH'
        ? S.wfhAdvanceHint
        : kind === 'ON_DUTY'
          ? `${S.onDutyHint} ${S.backDaysHint(info.backDays)}`
          : kind === 'TOUR'
            ? `${S.tourHint} ${S.backDaysHint(info.backDays)}`
            : kind === 'CORRECTION'
              ? `${S.correctionHint} ${S.correctionLimitHint(info.correctionMaxPerMonth ?? 3)}`
              : S.backDaysHint(info.backDays);
  const canHalf = kind === 'LEAVE' && !!type?.halfDayAllowed && from === to;
  const setFromDay = (d: string) => {
    setFrom(d);
    if (to < d) setTo(d);
  };

  const send = async () => {
    setBusy(true);
    try {
      const token = await getToken();
      if (!token) return;
      await api.sendRequest(token, {
        kind,
        leaveTypeId: kind === 'LEAVE' ? typeId : null,
        fromDay: from,
        toDay: timed ? from : to,
        half: canHalf && half !== 'NONE' ? half : null,
        fromMin: timed ? fromMin : null,
        toMin: timed ? toMin : null,
        reason: reason.trim() || null,
      });
      Alert.alert(title, S.requestSent, [{ text: S.ok, onPress: () => router.back() }]);
    } catch (e) {
      Alert.alert(title, message(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title }} />
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <Card style={{ gap: 16 }}>
          {kind === 'LEAVE' ? (
            <View style={{ gap: 6 }}>
              <Text style={[styles.label, { color: c.muted }]}>{S.leaveTypeLabel}</Text>
              <Choice options={info.leaveTypes.map((t) => ({ value: t.id, label: t.name, sub: t.left === null ? S.noLimit : S.leaveLeft(t.code, t.left) }))} value={typeId} onChange={setTypeId} />
            </View>
          ) : null}

          <Stepper label={timed ? S.dateLabel : S.fromDate} value={showDay(from)} onPrev={() => setFromDay(addDays(from, -1))} onNext={() => setFromDay(addDays(from, 1))} prevOff={from <= earliest} nextOff={from >= latest} />
          {!timed ? <Stepper label={S.toDate} value={showDay(to)} onPrev={() => setTo(addDays(to, -1))} onNext={() => setTo(addDays(to, 1))} prevOff={to <= from} nextOff={to >= addDays(from, 61)} /> : null}

          {canHalf ? (
            <Choice
              options={[
                { value: 'NONE', label: S.wholeDay },
                { value: 'FIRST', label: S.firstHalf },
                { value: 'SECOND', label: S.secondHalf },
              ]}
              value={half}
              onChange={(v) => setHalf(v as 'NONE' | 'FIRST' | 'SECOND')}
            />
          ) : null}

          {timed ? (
            <View style={styles.pair}>
              <View style={{ flex: 1 }}>
                <Stepper label={kind === 'CORRECTION' ? S.timeIn : S.fromTime} value={clock(fromMin)} onPrev={() => setFromMin(Math.max(0, fromMin - 15))} onNext={() => (setFromMin(fromMin + 15), toMin <= fromMin + 15 && setToMin(fromMin + 30))} nextOff={fromMin >= 1425} />
              </View>
              <View style={{ flex: 1 }}>
                <Stepper label={kind === 'CORRECTION' ? S.timeOut : S.toTime} value={clock(toMin)} onPrev={() => setToMin(toMin - 15)} onNext={() => setToMin(toMin + 15)} prevOff={toMin <= fromMin + 15} nextOff={toMin >= fromMin + maxLen || toMin >= 1440} />
              </View>
            </View>
          ) : null}

          <View style={{ gap: 6 }}>
            <Text style={[styles.label, { color: c.muted }]}>{S.reasonLabel}</Text>
            <TextInput value={reason} onChangeText={setReason} maxLength={300} multiline placeholder={S.reasonPlaceholder} placeholderTextColor={c.muted} style={[styles.input, { borderColor: c.border, color: c.text, backgroundColor: c.input }]} />
          </View>

          {/* What this asks for: the days, and for leave how much of the type is left now. */}
          {!timed ? (
            <View style={[styles.summary, { backgroundColor: c.primarySoft }]}>
              <Text style={[styles.summaryBig, { color: c.primary }]}>{canHalf && half !== 'NONE' ? `${S.spanDays(1)} · ${half === 'FIRST' ? S.firstHalf : S.secondHalf}` : S.spanDays(span)}</Text>
              {kind === 'LEAVE' && type ? <Text style={{ color: c.text, fontSize: 14 }}>{S.leaveLeftNow(type.name, type.left === null ? S.noLimit : String(type.left))}</Text> : null}
              {span > 1 ? <Text style={{ color: c.muted, fontSize: 12 }}>{S.offDaysNote}</Text> : null}
            </View>
          ) : null}
          <Body muted style={{ fontSize: 13 }}>{hint}</Body>
          <Button title={S.sendToAdmin} busy={busy} disabled={kind === 'LEAVE' && !typeId} onPress={() => void send()} />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  scroll: { padding: 16, paddingBottom: 32 },
  label: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
  stepper: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 10, minHeight: 52 },
  step: { width: 52, height: 52, alignItems: 'center', justifyContent: 'center' },
  value: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { borderWidth: 1.5, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, minHeight: 44, justifyContent: 'center' },
  choiceText: { fontSize: 14, fontWeight: '700' },
  choiceSub: { fontSize: 12 },
  pair: { flexDirection: 'row', gap: 10 },
  summary: { borderRadius: 12, padding: 12, gap: 4 },
  summaryBig: { fontSize: 16, fontWeight: '800' },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, minHeight: 72, fontSize: 15, textAlignVertical: 'top' },
});
