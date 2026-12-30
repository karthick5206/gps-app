import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect } from 'expo-router';
import { Camera, ChevronLeft, ChevronRight, Plus, Receipt } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Image, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Body, Button, Card, Chip } from '@/components/ui';
import { NetworkError } from '@/lib/api';
import { EXPENSE_CATEGORIES, JS, expensesApi, herePosition, inr, jobsCache, type Expense, type ExpenseCategory, type ExpenseStatus, type ExpenseHistory, type PhoneExpenses } from '@/lib/jobs';
import { PICKER_JPEG } from '@/lib/photo-notes';
import { getToken } from '@/lib/state';
import { serverText } from '@/lib/strings';
import { useColors } from '@/lib/theme';

/** India date (YYYY-MM-DD) of now + `days`. */
const istDay = (days = 0) => new Date(Date.now() + 5.5 * 3600e3 + days * 86_400e3).toISOString().slice(0, 10);
const shiftMonth = (m: string, by: number) => {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + by, 1));
  return d.toISOString().slice(0, 7);
};
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const tone = (s: ExpenseStatus) => (s === 'APPROVED' || s === 'PAID' ? 'success' : s === 'REJECTED' ? 'danger' : 'warn');
const errText = (e: unknown) => (e instanceof NetworkError ? JS.offlineClaim : e instanceof Error ? serverText(e.message) : JS.error);

type Draft = { category: ExpenseCategory | null; amount: string; day: string; note: string; jobId: string | null; photo: { uri: string; type: string } | null };
const emptyDraft = (): Draft => ({ category: null, amount: '', day: istDay(), note: '', jobId: null, photo: null });

/** My expenses: claims for money spent on work (bill photo optional), with the office's decision. */
export default function ExpensesScreen() {
  const c = useColors();
  const [month, setMonth] = useState(istDay().slice(0, 7));
  const [data, setData] = useState<PhoneExpenses | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [hist, setHist] = useState<ExpenseHistory | null>(null);
  const [showHist, setShowHist] = useState(false);

  const load = useCallback(async (m: string) => {
    const t = await getToken();
    setToken(t);
    if (!t) return;
    try {
      setData(await expensesApi.list(t, m));
      setError(null);
      // History is optional: older servers have no endpoint, so the button just stays hidden.
      expensesApi.history(t).then((h) => setHist(h.enabled ? h : null), () => setHist(null));
    } catch (e) {
      setError(errText(e));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load(month);
    }, [load, month]),
  );

  const go = (by: number) => {
    const m = shiftMonth(month, by);
    if (m > istDay().slice(0, 7)) return;
    setData(null);
    setMonth(m);
  };

  const takeBill = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return;
    const shot = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], ...PICKER_JPEG });
    const a = shot.canceled ? null : shot.assets[0];
    if (a && draft) setDraft({ ...draft, photo: { uri: a.uri, type: a.mimeType || 'image/jpeg' } });
  };

  const send = async () => {
    if (!draft || !token) return;
    const amount = Number(draft.amount);
    if (!draft.category) return Alert.alert(JS.expenses, JS.forWhat);
    if (!Number.isFinite(amount) || amount <= 0) return Alert.alert(JS.expenses, JS.amountNeeded);
    setBusy(true);
    try {
      const pos = await herePosition();
      const next = await expensesApi.create(token, { day: draft.day, category: draft.category, amount, note: draft.note.trim() || null, jobId: draft.jobId, photo: draft.photo, lat: pos?.lat ?? null, lng: pos?.lng ?? null });
      setDraft(null);
      if (next.month === month) setData(next);
      else void load(month);
      Alert.alert(JS.expenses, JS.claimSent);
    } catch (e) {
      Alert.alert(JS.expenses, errText(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = (x: Expense) =>
    Alert.alert(JS.expenses, JS.removeClaim, [
      { text: JS.cancel, style: 'cancel' },
      {
        text: JS.remove,
        style: 'destructive',
        onPress: () =>
          void (async () => {
            if (!token) return;
            try {
              setData(await expensesApi.remove(token, x.id));
            } catch (e) {
              Alert.alert(JS.expenses, errText(e));
            }
          })(),
      },
    ]);

  const input = [styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.card }];
  const jobs = (jobsCache.get()?.jobs ?? []).filter((j) => !['CANCELLED', 'REJECTED', 'PENDING_APPROVAL', 'UNASSIGNED'].includes(j.status));

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={{ backgroundColor: c.background }}
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            colors={[c.primary]}
            onRefresh={async () => {
              setRefreshing(true);
              await load(month);
              setRefreshing(false);
            }}
          />
        }
      >
        <Body muted>{JS.expensesHint}</Body>

        {draft ? (
          <Card style={{ gap: 10 }}>
            <Text style={[styles.label, { color: c.text }]}>{JS.newClaim}</Text>
            <Text style={{ color: c.text }}>{JS.forWhat}</Text>
            <View style={styles.chips}>
              {EXPENSE_CATEGORIES.map((k) => (
                <Option key={k} label={JS.categories[k]} on={draft.category === k} onPress={() => setDraft({ ...draft, category: k })} />
              ))}
            </View>
            <Text style={{ color: c.text }}>{JS.amount}</Text>
            <TextInput value={draft.amount} onChangeText={(v) => setDraft({ ...draft, amount: v.replace(/[^0-9.]/g, '') })} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={c.muted} style={input} />
            <Text style={{ color: c.text }}>{JS.when}</Text>
            <View style={styles.chips}>
              <Option label={JS.todayLabel} on={draft.day === istDay()} onPress={() => setDraft({ ...draft, day: istDay() })} />
              <Option label={JS.yesterday} on={draft.day === istDay(-1)} onPress={() => setDraft({ ...draft, day: istDay(-1) })} />
              <TextInput
                value={draft.day}
                onChangeText={(v) => setDraft({ ...draft, day: v.replace(/[^0-9-]/g, '').slice(0, 10) })}
                placeholder="YYYY-MM-DD"
                placeholderTextColor={c.muted}
                style={[input, { minWidth: 130, paddingVertical: 6, minHeight: 38 }]}
              />
            </View>
            {jobs.length ? (
              <>
                <Text style={{ color: c.text }}>{JS.forJob}</Text>
                <View style={styles.chips}>
                  <Option label={JS.noJob} on={!draft.jobId} onPress={() => setDraft({ ...draft, jobId: null })} />
                  {jobs.slice(0, 12).map((j) => (
                    <Option key={j.id} label={`${j.number} · ${j.customerName || j.title}`} on={draft.jobId === j.id} onPress={() => setDraft({ ...draft, jobId: j.id })} />
                  ))}
                </View>
              </>
            ) : null}
            <TextInput value={draft.note} onChangeText={(v) => setDraft({ ...draft, note: v })} multiline maxLength={500} placeholder={JS.note} placeholderTextColor={c.muted} style={[input, styles.multiline]} />
            <Text style={{ color: c.text }}>{JS.billPhoto}</Text>
            {draft.photo ? <Image source={{ uri: draft.photo.uri }} style={styles.bill} /> : null}
            <Button title={draft.photo ? JS.retake : JS.takeBill} variant="outline" icon={<Camera color={c.primary} size={18} />} onPress={() => void takeBill()} />
            <View style={styles.row2}>
              <View style={{ flex: 1 }}>
                <Button title={JS.cancel} variant="outline" onPress={() => setDraft(null)} disabled={busy} />
              </View>
              <View style={{ flex: 1 }}>
                <Button title={JS.sendClaim} onPress={() => void send()} busy={busy} disabled={busy} />
              </View>
            </View>
          </Card>
        ) : (
          <Button title={JS.newClaim} icon={<Plus color={c.primaryText} size={18} />} onPress={() => setDraft(emptyDraft())} />
        )}

        <View style={[styles.row2, { alignItems: 'center', justifyContent: 'space-between' }]}>
          <Pressable accessibilityRole="button" accessibilityLabel="Previous month" onPress={() => go(-1)} style={styles.arrow}>
            <ChevronLeft color={c.text} size={22} />
          </Pressable>
          <Text style={[styles.label, { color: c.text }]}>{monthName(month)}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Next month" onPress={() => go(1)} style={styles.arrow} disabled={month >= istDay().slice(0, 7)}>
            <ChevronRight color={month >= istDay().slice(0, 7) ? c.border : c.text} size={22} />
          </Pressable>
        </View>

        {error ? <Body muted>{error}</Body> : null}
        {showHist && hist ? (
          <>
            <Text style={[styles.label, { color: c.text, fontSize: 18 }]}>{JS.expenseHistoryTitle}</Text>
            <View style={styles.row2}>
              <View style={[styles.tile, { backgroundColor: c.primarySoft }]}>
                <Text style={{ color: c.primary, fontSize: 18, fontWeight: '800' }}>{inr(hist.yearClaimed)}</Text>
                <Text style={{ color: c.primary, fontSize: 12, fontWeight: '600' }}>{JS.yearClaimed}</Text>
              </View>
              <View style={[styles.tile, { backgroundColor: c.accentSoft }]}>
                <Text style={{ color: c.accentText, fontSize: 18, fontWeight: '800' }}>{inr(hist.pending)}</Text>
                <Text style={{ color: c.accentText, fontSize: 12, fontWeight: '600' }}>{JS.stillPending}</Text>
              </View>
            </View>
            {hist.months.length === 0 ? <Body muted>{JS.noHistory}</Body> : null}
            {hist.months.map((m) => (
              <Pressable key={m.month} accessibilityRole="button" onPress={() => { setShowHist(false); setMonth(m.month); }}>
                <Card style={{ gap: 4 }}>
                  <View style={[styles.row2, { justifyContent: 'space-between', alignItems: 'center' }]}>
                    <Text style={[styles.label, { color: c.text }]}>{monthName(m.month)}</Text>
                    <Text style={[styles.label, { color: c.text }]}>{inr(m.claimed)}</Text>
                  </View>
                  <Text style={{ color: m.pending ? c.accentText : c.muted }}>{JS.historyRow(m.count, inr(m.paid), m.pending ? inr(m.pending) : '')}</Text>
                </Card>
              </Pressable>
            ))}
            <Button title={JS.backToMonth} variant="outline" onPress={() => setShowHist(false)} />
          </>
        ) : !data ? (
          error ? null : <ActivityIndicator color={c.primary} />
        ) : (
          <>
            <View style={[styles.sum, { backgroundColor: c.primary }]}>
              <Text style={styles.sumLabel}>{JS.monthClaimed}</Text>
              <Text style={styles.sumBig}>{inr(data.totals.pending + data.totals.approved + data.totals.paid)}</Text>
            </View>
            <View style={styles.row2}>
              {(
                [
                  [JS.tileWaiting, data.totals.pending, c.accentSoft, c.accentText],
                  [JS.tileToPay, data.totals.approved, c.primarySoft, c.primary],
                  [JS.tilePaid, data.totals.paid, c.successSoft, c.successText],
                ] as const
              ).map(([l, n, bg, fg]) => (
                <View key={l} style={[styles.tile, { backgroundColor: bg }]}>
                  <Text style={{ color: fg, fontSize: 17, fontWeight: '800' }}>{inr(n)}</Text>
                  <Text style={{ color: fg, fontSize: 12, fontWeight: '600' }} numberOfLines={2}>{l}</Text>
                </View>
              ))}
            </View>
            {hist ? <Button title={JS.historyButton} variant="outline" onPress={() => setShowHist(true)} /> : null}
            {data.claims.length === 0 ? (
              <Card style={{ alignItems: 'center', gap: 8, paddingVertical: 24 }}>
                <Receipt color={c.muted} size={28} />
                <Body muted>{JS.noClaims}</Body>
              </Card>
            ) : null}
            {data.claims.map((x) => (
              <Card key={x.id} style={{ gap: 6 }}>
                <View style={[styles.row2, { justifyContent: 'space-between', alignItems: 'center' }]}>
                  <Text style={[styles.label, { color: c.text, flex: 1 }]}>
                    {JS.categories[x.category]} · {inr(x.amount)}
                  </Text>
                  <Chip label={JS.claimStatus[x.status]} tone={tone(x.status)} dot />
                </View>
                <Text style={{ color: c.muted }}>
                  {x.day}
                  {x.jobNumber ? ` · ${x.jobNumber}` : ''}
                </Text>
                {x.note ? <Body>{x.note}</Body> : null}
                <Steps x={x} />
                {x.hasPhoto && token ? <Image source={expensesApi.photoSource(token, x.id)} style={styles.thumb} /> : null}
                {x.status === 'PENDING' ? <Button title={JS.remove} variant="ghost" onPress={() => remove(x)} /> : null}
              </Card>
            ))}
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** Sent → Waiting / Approved → To be paid / Paid, or Rejected with the reason. */
function Steps({ x }: { x: Expense }) {
  const c = useColors();
  const d = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '');
  const steps: { label: string; done: boolean; bad?: boolean }[] = [{ label: JS.stepSent, done: true }];
  if (x.status === 'PENDING') steps.push({ label: JS.stepWaiting, done: false });
  else if (x.status === 'REJECTED') steps.push({ label: JS.stepRejected(x.decisionNote), done: true, bad: true });
  else {
    steps.push({ label: JS.stepApproved(d(x.approvedAt ?? (x.status === 'APPROVED' ? x.decidedAt : null))), done: true });
    steps.push(x.status === 'PAID' ? { label: JS.stepPaid(d(x.paidAt ?? x.decidedAt), x.payMethod ? JS.payMethods[x.payMethod] : ''), done: true } : { label: JS.stepToPay, done: false });
  }
  return (
    <View style={styles.steps}>
      {steps.map((s, i) => (
        <View key={i} style={styles.stepWrap}>
          {i > 0 ? <Text style={{ color: c.muted }}>→</Text> : null}
          <Text style={[styles.step, { backgroundColor: s.bad ? '#fee2e2' : s.done ? '#dcfce7' : c.border, color: s.bad ? '#991b1b' : s.done ? '#166534' : c.text }]}>{s.label}</Text>
        </View>
      ))}
    </View>
  );
}

function Option({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={onPress} style={[styles.option, { borderColor: on ? c.primary : c.border, backgroundColor: on ? c.primarySoft : c.card }]}>
      <Text style={{ color: on ? c.primary : c.text, fontWeight: on ? '700' : '400' }} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sum: { borderRadius: 18, padding: 16, gap: 4 },
  tile: { flex: 1, borderRadius: 14, padding: 12, gap: 4, minHeight: 72 },
  sumLabel: { color: '#ffffffcc', fontSize: 13, fontWeight: '600' },
  sumBig: { color: '#fff', fontSize: 30, fontWeight: '800' },
  sumLine: { color: '#ffffffe6', fontSize: 13 },
  steps: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 },
  stepWrap: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  step: { fontSize: 12, fontWeight: '600', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' },
  scroll: { padding: 16, gap: 12, paddingBottom: 60 },
  label: { fontSize: 16, fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  row2: { flexDirection: 'row', gap: 8 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, minHeight: 46 },
  multiline: { minHeight: 70, textAlignVertical: 'top' },
  option: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, maxWidth: '100%' },
  bill: { width: '100%', height: 180, borderRadius: 10, backgroundColor: '#e5e7eb' },
  thumb: { width: 96, height: 96, borderRadius: 10, backgroundColor: '#e5e7eb' },
  arrow: { padding: 8 },
});
