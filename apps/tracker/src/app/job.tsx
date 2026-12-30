import { File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { Camera, MapPin, Navigation, Phone, Plus, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { SignaturePad } from '@/components/SignaturePad';
import { Body, Button, Card, Chip } from '@/components/ui';
import { PICKER_JPEG } from '@/lib/photo-notes';
import { CLOSED, COLLECT_METHODS, JS, NEXT_STEP, QUEUEABLE, herePosition, inr, jobsApi, jobsCache, queuePhoto, queueStep, queuedPhotos, statusTone, windowText, type CollectMethod, type Job, type JobField, type JobStatus, type OrderItem } from '@/lib/jobs';
import { NetworkError } from '@/lib/api';
import { getToken } from '@/lib/state';
import { serverText } from '@/lib/strings';
import { useColors } from '@/lib/theme';

const errText = (e: unknown) => (e instanceof Error ? serverText(e.message) : JS.error);

/** One job: the big next-step button, navigation, proof (photos, signature, customer code), the form and the note. */
export default function JobScreen() {
  const c = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [job, setJob] = useState<Job | null>(() => jobsCache.get()?.jobs.find((j) => j.id === id) ?? null);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState(job?.note ?? '');
  const [answers, setAnswers] = useState<Record<string, unknown>>(job?.answers ?? {});
  const [ask, setAsk] = useState<JobStatus | null>(null);
  const [retryIn, setRetryIn] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [codeSentTo, setCodeSentTo] = useState<string | null | undefined>(undefined);
  const [signing, setSigning] = useState(false);
  const [waitingPhotos, setWaitingPhotos] = useState(0);
  const [qr, setQr] = useState<{ svg: string; upiId: string; name: string | null; amount: number } | null>(null);
  const [money, setMoney] = useState<{ open: boolean; collected: string; method: CollectMethod | null; ref: string; items: { name: string; qty: string; rate: string }[] }>(() => moneyOf(job));

  useEffect(() => {
    void (async () => {
      const t = await getToken();
      setToken(t);
      if (!t) return;
      const list = await jobsApi.list(t).catch(() => null);
      if (!list) return;
      jobsCache.set(list);
      const j = list.jobs.find((x) => x.id === id);
      if (j) {
        setJob(j);
        setNote(j.note ?? '');
        setAnswers(j.answers ?? {});
        setMoney(moneyOf(j));
      }
      setWaitingPhotos(await queuedPhotos(id));
    })();
  }, [id]);

  const update = (j: Job) => {
    setJob(j);
    jobsCache.put(j);
  };

  const run = async (key: string, fn: (t: string) => Promise<void>) => {
    if (!token) return;
    setBusy(key);
    try {
      await fn(token);
    } catch (e) {
      Alert.alert(JS.title, errText(e));
    } finally {
      setBusy(null);
    }
  };

  if (!job) {
    return (
      <View style={[styles.center, { backgroundColor: c.background }]}>
        <Stack.Screen options={{ title: JS.title }} />
        <ActivityIndicator color={c.primary} />
      </View>
    );
  }

  const closed = CLOSED.includes(job.status) || job.status === 'PENDING_APPROVAL';
  const next = NEXT_STEP[job.status];
  const proof = job.type.proof;
  const photos = job.photos.filter((p) => p.kind === 'PHOTO');
  const working = job.status === 'ARRIVED' || job.status === 'IN_PROGRESS';
  const showProof = working || job.status === 'COMPLETED';
  const canHandBack = job.status === 'ASSIGNED' && (jobsCache.get()?.staffCanReject ?? true);
  const canFail = ['ACCEPTED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'].includes(job.status);

  const move = (status: JobStatus, why?: string) =>
    run(`status:${status}`, async (t) => {
      // Payment / order typed but not saved yet goes with the completion.
      if (status === 'COMPLETED' && money.open) await jobsApi.save(t, job.id, moneyBody());
      const pos = await herePosition();
      const retryDay = status === 'FAILED' && retryIn ? new Date(Date.now() + 5.5 * 3600e3 + retryIn * 86_400e3).toISOString().slice(0, 10) : undefined;
      const body = { status, note: why ?? (status === 'COMPLETED' ? note.trim() || null : undefined), lat: pos?.lat ?? null, lng: pos?.lng ?? null, answers: status === 'COMPLETED' ? answers : undefined, retryDay };
      let j: Job;
      try {
        j = await jobsApi.status(t, job.id, body);
      } catch (e) {
        // No signal: keep the step on the phone (with its time) and send it later.
        if (!(e instanceof NetworkError) || !QUEUEABLE.includes(status)) throw e;
        await queueStep({ jobId: job.id, kind: 'status', body });
        j = { ...job, status };
        Alert.alert(JS.title, JS.savedOffline);
      }
      update(j);
      setAsk(null);
      setReason('');
      setRetryIn(null);
      if (CLOSED.includes(j.status)) router.back();
    });

  const takePhoto = () =>
    run('photo', async (t) => {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) return;
      const shot = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], ...PICKER_JPEG });
      const a = shot.canceled ? null : shot.assets[0];
      if (!a) return;
      const pos = await herePosition();
      try {
        update(await jobsApi.photo(t, job.id, { uri: a.uri, type: a.mimeType || 'image/jpeg', name: 'job.jpg' }, 'PHOTO', pos));
      } catch (e) {
        // No signal: keep the photo on the phone and send it with the other saved steps.
        if (!(e instanceof NetworkError)) throw e;
        await queuePhoto(job.id, a.uri, pos);
        setWaitingPhotos(await queuedPhotos(job.id));
        Alert.alert(JS.title, JS.photoSavedOffline);
      }
    });

  const removePhoto = (photoId: string) =>
    Alert.alert(JS.title, 'Remove this photo?', [
      { text: JS.cancel, style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void run('photo', async (t) => update(await jobsApi.removePhoto(t, job.id, photoId))) },
    ]);

  const saveSignature = (svg: string) =>
    run('sign', async (t) => {
      const f = new File(Paths.cache, `signature-${job.id}.svg`);
      f.create({ overwrite: true });
      f.write(svg);
      update(await jobsApi.photo(t, job.id, { uri: f.uri, type: 'image/svg+xml', name: 'signature.svg' }, 'SIGNATURE', null));
      setSigning(false);
    });

  const moneyBody = () => {
    if (!money.open) return {};
    const collected = money.collected.trim() === '' ? null : Number(money.collected);
    const orderItems: OrderItem[] = money.items.filter((x) => x.name.trim()).map((x) => ({ name: x.name.trim(), qty: Number(x.qty) || 1, rate: Number(x.rate) || 0 }));
    return { collected: collected !== null && Number.isFinite(collected) ? collected : null, collectMethod: collected ? money.method : null, collectRef: money.ref.trim() || null, orderItems };
  };

  const save = () =>
    run('save', async (t) => {
      const body = { note: note.trim() || null, answers, ...moneyBody() };
      try {
        update(await jobsApi.save(t, job.id, body));
      } catch (e) {
        if (!(e instanceof NetworkError)) throw e;
        await queueStep({ jobId: job.id, kind: 'save', body });
        Alert.alert(JS.title, JS.savedOffline);
      }
    });

  const openMaps = () => {
    if (job.lat === null || job.lng === null) return;
    const { lat, lng } = job;
    const google = () => {
      const url = Platform.OS === 'ios' ? `http://maps.apple.com/?daddr=${lat},${lng}` : `google.navigation:q=${lat},${lng}`;
      Linking.openURL(url).catch(() => Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`));
    };
    if (Platform.OS !== 'android') return google();
    // Android: geo: opens the phone's own chooser, so free OpenStreetMap apps (Organic Maps, OsmAnd) work too.
    const label = encodeURIComponent(job.customerName ?? job.title);
    Alert.alert(JS.navigateWith, undefined, [
      { text: JS.navigateGoogle, onPress: google },
      { text: JS.navigateOther, onPress: () => Linking.openURL(`geo:${lat},${lng}?q=${lat},${lng}(${label})`).catch(google) },
      { text: JS.close, style: 'cancel' },
    ]);
  };

  const showQr = async (amount: number) => {
    const t = token ?? (await getToken());
    if (!t) return;
    try {
      const r = await jobsApi.upiQr(t, job.id, amount);
      setQr({ ...r, amount });
    } catch (e) {
      Alert.alert(JS.title, e instanceof Error ? serverText(e.message) : String(e));
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={{ backgroundColor: c.background }} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <Stack.Screen options={{ title: job.number }} />
        <Card style={[{ gap: 6, borderLeftWidth: 5, borderLeftColor: job.typeColor }]}>
          <Text style={[styles.h1, { color: c.text }]}>{job.title}</Text>
          <Text style={{ color: c.muted }}>
            {job.typeName} · {job.day} · {windowText(job)}
          </Text>
          <View style={styles.chips}>
            <Chip label={JS.status[job.status]} tone={statusTone(job.status)} dot />
            {job.late ? <Chip label={JS.late} tone="warn" /> : null}
          </View>
          {job.closeReason ? <Body muted>{JS.reason(job.closeReason)}</Body> : null}
          {job.description ? <Body>{job.description}</Body> : null}
        </Card>

        {!closed && next ? (
          next === 'COMPLETED' ? null : <Button title={JS.step[next] ?? next} onPress={() => void move(next)} busy={busy === `status:${next}`} disabled={!!busy} />
        ) : null}

        {job.customerName || job.address || job.contactMobile ? (
          <Card style={{ gap: 8 }}>
            {job.customerName || job.contactName ? <Text style={[styles.label, { color: c.text }]}>{[job.customerName, job.contactName].filter(Boolean).join(' · ')}</Text> : null}
            {job.address ? (
              <View style={styles.inline}>
                <MapPin color={c.muted} size={16} />
                <Body style={{ flex: 1 }}>{job.address}</Body>
              </View>
            ) : null}
            <View style={styles.row2}>
              {job.lat !== null ? (
                <View style={{ flex: 1 }}>
                  <Button title={JS.navigate} variant="outline" icon={<Navigation color={c.primary} size={18} />} onPress={openMaps} />
                </View>
              ) : null}
              {job.contactMobile ? (
                <View style={{ flex: 1 }}>
                  <Button title={JS.call} variant="outline" icon={<Phone color={c.primary} size={18} />} onPress={() => Linking.openURL(`tel:${job.contactMobile}`)} />
                </View>
              ) : null}
            </View>
          </Card>
        ) : null}

        {showProof ? (
          <Card style={{ gap: 12 }}>
            <Text style={[styles.label, { color: c.text }]}>{JS.proof}</Text>

            {proof.photo !== 'OFF' ? (
              <View style={{ gap: 8 }}>
                <Text style={{ color: c.text }}>
                  {JS.photos(photos.length, proof.photo === 'REQUIRED' ? proof.minPhotos : 0)} · {proof.photo === 'REQUIRED' ? JS.required : JS.optional}
                </Text>
                <View style={styles.photos}>
                  {photos.map((p) =>
                    token ? (
                      <Pressable key={p.id} onLongPress={() => !closed && removePhoto(p.id)} accessibilityLabel="Photo">
                        <Image source={jobsApi.photoSource(token, job.id, p.id)} style={styles.thumb} />
                      </Pressable>
                    ) : null,
                  )}
                </View>
                {waitingPhotos ? <Chip label={JS.photosWaiting(waitingPhotos)} tone="idle" /> : null}
                {!CLOSED.includes(job.status) ? <Button title={JS.addPhoto} variant="outline" icon={<Camera color={c.primary} size={18} />} onPress={() => void takePhoto()} busy={busy === 'photo'} disabled={!!busy} /> : null}
              </View>
            ) : null}

            {proof.signature !== 'OFF' ? (
              <View style={{ gap: 8 }}>
                <Text style={{ color: c.text }}>
                  {JS.signature} · {proof.signature === 'REQUIRED' ? JS.required : JS.optional}
                </Text>
                {job.hasSignature && !signing ? (
                  <View style={styles.inline}>
                    <Chip label={JS.signed} tone="success" dot />
                    {!CLOSED.includes(job.status) ? <Button title={JS.clear} variant="ghost" onPress={() => setSigning(true)} /> : null}
                  </View>
                ) : !CLOSED.includes(job.status) ? (
                  <SignaturePad onSave={(svg) => void saveSignature(svg)} busy={busy === 'sign'} />
                ) : null}
              </View>
            ) : null}

            {proof.customerOtp !== 'OFF' ? (
              <View style={{ gap: 8 }}>
                <Text style={{ color: c.text }}>
                  {JS.customerCode} · {proof.customerOtp === 'REQUIRED' ? JS.required : JS.optional}
                </Text>
                {job.otpVerified ? (
                  <Chip label={JS.verified} tone="success" dot />
                ) : !CLOSED.includes(job.status) ? (
                  <>
                    <Button
                      title={JS.sendCode}
                      variant="outline"
                      busy={busy === 'otp'}
                      disabled={!!busy}
                      onPress={() =>
                        void run('otp', async (t) => {
                          const r = await jobsApi.sendOtp(t, job.id);
                          setCodeSentTo(r.to);
                        })
                      }
                    />
                    {codeSentTo !== undefined ? <Body muted>{JS.codeSent(codeSentTo)}</Body> : null}
                    <View style={styles.row2}>
                      <TextInput value={code} onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} placeholder={JS.codePlaceholder} placeholderTextColor={c.muted} keyboardType="number-pad" style={[styles.input, { flex: 1, color: c.text, borderColor: c.border, backgroundColor: c.card }]} />
                      <View style={{ flex: 1 }}>
                        <Button title={JS.verify} onPress={() => void run('verify', async (t) => update(await jobsApi.verifyOtp(t, job.id, code)))} disabled={code.length !== 6 || !!busy} busy={busy === 'verify'} />
                      </View>
                    </View>
                  </>
                ) : null}
              </View>
            ) : null}
          </Card>
        ) : null}

        {showProof && job.type.fields.length ? (
          <Card style={{ gap: 12 }}>
            <Text style={[styles.label, { color: c.text }]}>{JS.form}</Text>
            {job.type.fields.map((f) => (
              <FieldInput key={f.id} field={f} value={answers[f.id]} disabled={CLOSED.includes(job.status)} onChange={(v) => setAnswers((a) => ({ ...a, [f.id]: v }))} />
            ))}
          </Card>
        ) : null}

        {showProof && proof.note !== 'OFF' ? (
          <Card style={{ gap: 8 }}>
            <Text style={[styles.label, { color: c.text }]}>
              {JS.note} · {proof.note === 'REQUIRED' ? JS.required : JS.optional}
            </Text>
            <TextInput value={note} onChangeText={setNote} editable={!CLOSED.includes(job.status)} multiline maxLength={1000} placeholder={JS.notePlaceholder} placeholderTextColor={c.muted} style={[styles.input, styles.multiline, { color: c.text, borderColor: c.border, backgroundColor: c.card }]} />
          </Card>
        ) : null}

        {showProof ? (
          <MoneyCard value={money} onChange={setMoney} disabled={CLOSED.includes(job.status)} onUpiQr={jobsCache.get()?.upi ? showQr : undefined} />
        ) : null}

        {working ? (
          <View style={{ gap: 8 }}>
            {job.type.fields.length || proof.note !== 'OFF' || money.open ? <Button title={JS.save} variant="outline" onPress={() => void save()} busy={busy === 'save'} disabled={!!busy} /> : null}
            <Button title={JS.step.COMPLETED ?? 'Complete job'} onPress={() => void move('COMPLETED')} busy={busy === 'status:COMPLETED'} disabled={!!busy} />
          </View>
        ) : null}

        {ask ? (
          <Card style={{ gap: 8 }}>
            <Text style={[styles.label, { color: c.text }]}>{ask === 'REJECTED' ? JS.handBackAsk : JS.failAsk}</Text>
            {ask === 'FAILED' && (jobsCache.get()?.failReasons ?? []).length ? (
              <View style={styles.chips}>
                {(jobsCache.get()?.failReasons ?? []).map((r) => {
                  const on = reason.trim() === r || reason.startsWith(`${r}: `);
                  return (
                    <Pressable key={r} accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={() => setReason(on ? '' : r)} style={[styles.reasonChip, { borderColor: on ? c.danger : c.border, backgroundColor: on ? c.dangerSoft : c.card }]}>
                      <Text style={{ color: on ? c.dangerText : c.text, fontSize: 14, fontWeight: '600' }}>{r}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            {ask === 'FAILED' ? <Text style={{ color: c.muted, fontSize: 13 }}>{JS.failNoteHint}</Text> : null}
            <TextInput value={reason} onChangeText={setReason} multiline maxLength={300} style={[styles.input, styles.multiline, { color: c.text, borderColor: c.border, backgroundColor: c.card }]} />
            {ask === 'FAILED' ? (
              <>
                <Text style={{ color: c.text, fontSize: 14, fontWeight: '700' }}>{JS.retryAsk}</Text>
                <View style={styles.chips}>
                  {(
                    [
                      [null, JS.retryNone],
                      [1, JS.retryTomorrow],
                      [2, JS.retryIn2],
                      [7, JS.retryNextWeek],
                    ] as const
                  ).map(([n, l]) => (
                    <Pressable key={l} accessibilityRole="radio" accessibilityState={{ checked: retryIn === n }} onPress={() => setRetryIn(n)} style={[styles.reasonChip, { borderColor: retryIn === n ? c.primary : c.border, backgroundColor: retryIn === n ? c.primarySoft : c.card }]}>
                      <Text style={{ color: retryIn === n ? c.primary : c.text, fontSize: 14, fontWeight: '600' }}>{l}</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            ) : null}
            <View style={styles.row2}>
              <View style={{ flex: 1 }}>
                <Button title={JS.cancel} variant="outline" onPress={() => setAsk(null)} />
              </View>
              <View style={{ flex: 1 }}>
                <Button title={JS.send} variant="danger" onPress={() => (reason.trim() ? void move(ask, reason.trim()) : Alert.alert(JS.title, JS.reasonNeeded))} busy={busy === `status:${ask}`} disabled={!!busy} />
              </View>
            </View>
          </Card>
        ) : (
          <View style={styles.row2}>
            {canHandBack ? (
              <View style={{ flex: 1 }}>
                <Button title={JS.handBack} variant="ghost" icon={<X color={c.muted} size={18} />} onPress={() => setAsk('REJECTED')} />
              </View>
            ) : null}
            {canFail ? (
              <View style={{ flex: 1 }}>
                <Button title={JS.fail} variant="ghost" icon={<X color={c.muted} size={18} />} onPress={() => setAsk('FAILED')} />
              </View>
            ) : null}
          </View>
        )}
        {CLOSED.includes(job.status) ? <Body muted>{JS.closed}</Body> : null}
      </ScrollView>
      <Modal visible={!!qr} transparent animationType="fade" onRequestClose={() => setQr(null)}>
        <View style={styles.qrBack}>
          <View style={[styles.qrCard, { backgroundColor: c.card }]}>
            <Text style={[styles.qrTitle, { color: c.text }]}>{qr ? JS.upiQrTitle(inr(qr.amount)) : ''}</Text>
            <View style={styles.qrBox}>{qr ? <SvgXml xml={qr.svg} width={240} height={240} /> : null}</View>
            {qr ? <Text style={{ color: c.text, textAlign: 'center' }}>{JS.upiPaidTo(qr.name ?? qr.upiId, qr.upiId)}</Text> : null}
            <Body muted>{JS.upiQrHint}</Body>
            <Button title={JS.close} onPress={() => setQr(null)} />
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

type Money = { open: boolean; collected: string; method: CollectMethod | null; ref: string; items: { name: string; qty: string; rate: string }[] };

function moneyOf(j: Job | null): Money {
  const items = (j?.orderItems ?? []).map((x) => ({ name: x.name, qty: String(x.qty), rate: x.rate ? String(x.rate) : '' }));
  const collected = j?.collected ?? null;
  return { open: collected !== null || items.length > 0, collected: collected === null ? '' : String(collected), method: j?.collectMethod ?? 'CASH', ref: j?.collectRef ?? '', items };
}

/** Money taken and items ordered on the visit (optional; folded until used). */
function MoneyCard({ value: m, onChange, disabled, onUpiQr }: { value: Money; onChange: (m: Money) => void; disabled: boolean; onUpiQr?: (amount: number) => void }) {
  const c = useColors();
  const input = [styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.card }];
  if (!m.open) {
    if (disabled) return null;
    return (
      <Card style={{ gap: 6 }}>
        <Body muted>{JS.moneyHint}</Body>
        <Button title={JS.addMoney} variant="outline" icon={<Plus color={c.primary} size={18} />} onPress={() => onChange({ ...m, open: true, items: m.items.length ? m.items : [] })} />
      </Card>
    );
  }
  const total = m.items.reduce((n, x) => n + (Number(x.qty) || 0) * (Number(x.rate) || 0), 0);
  const setItem = (i: number, k: 'name' | 'qty' | 'rate', v: string) => onChange({ ...m, items: m.items.map((x, n) => (n === i ? { ...x, [k]: k === 'name' ? v : v.replace(/[^0-9.]/g, '') } : x)) });
  return (
    <Card style={{ gap: 10 }}>
      <Text style={[styles.label, { color: c.text }]}>{JS.money}</Text>
      <View style={{ gap: 6 }}>
        <Text style={{ color: c.text }}>{JS.collected}</Text>
        <TextInput value={m.collected} editable={!disabled} onChangeText={(v) => onChange({ ...m, collected: v.replace(/[^0-9.]/g, '') })} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={c.muted} style={input} />
      </View>
      {m.collected.trim() && Number(m.collected) > 0 ? (
        <>
          <Text style={{ color: c.text }}>{JS.method}</Text>
          <View style={styles.chips}>
            {COLLECT_METHODS.map((k) => {
              const on = m.method === k;
              return (
                <Pressable key={k} disabled={disabled} accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={() => onChange({ ...m, method: k })} style={[styles.option, { borderColor: on ? c.primary : c.border, backgroundColor: on ? c.primarySoft : c.card }]}>
                  <Text style={{ color: on ? c.primary : c.text, fontWeight: on ? '700' : '400' }}>{JS.methods[k]}</Text>
                </Pressable>
              );
            })}
          </View>
          {m.method === 'UPI' && onUpiQr && !disabled ? <Button title={JS.showUpiQr} variant="outline" onPress={() => onUpiQr(Number(m.collected))} /> : null}
          {m.method && m.method !== 'CASH' ? <TextInput value={m.ref} editable={!disabled} onChangeText={(v) => onChange({ ...m, ref: v })} maxLength={60} placeholder={JS.ref} placeholderTextColor={c.muted} style={input} /> : null}
        </>
      ) : null}
      <Text style={{ color: c.text, marginTop: 4 }}>{JS.order}</Text>
      {m.items.map((x, i) => (
        <View key={i} style={styles.row2}>
          <TextInput value={x.name} editable={!disabled} onChangeText={(v) => setItem(i, 'name', v)} maxLength={120} placeholder={JS.item} placeholderTextColor={c.muted} style={[input, { flex: 3 }]} />
          <TextInput value={x.qty} editable={!disabled} onChangeText={(v) => setItem(i, 'qty', v)} keyboardType="decimal-pad" placeholder={JS.qty} placeholderTextColor={c.muted} style={[input, { flex: 1 }]} />
          <TextInput value={x.rate} editable={!disabled} onChangeText={(v) => setItem(i, 'rate', v)} keyboardType="decimal-pad" placeholder={JS.rate} placeholderTextColor={c.muted} style={[input, { flex: 1.4 }]} />
          {!disabled ? (
            <Pressable accessibilityRole="button" accessibilityLabel={JS.remove} onPress={() => onChange({ ...m, items: m.items.filter((_, n) => n !== i) })} style={{ justifyContent: 'center' }}>
              <X color={c.muted} size={20} />
            </Pressable>
          ) : null}
        </View>
      ))}
      {!disabled && m.items.length < 50 ? <Button title={JS.addItem} variant="ghost" icon={<Plus color={c.muted} size={18} />} onPress={() => onChange({ ...m, items: [...m.items, { name: '', qty: '1', rate: '' }] })} /> : null}
      {total > 0 ? <Text style={{ color: c.text, fontWeight: '700' }}>{JS.orderTotal(inr(total))}</Text> : null}
    </Card>
  );
}

function FieldInput({ field: f, value, onChange, disabled }: { field: JobField; value: unknown; onChange: (v: unknown) => void; disabled: boolean }) {
  const c = useColors();
  const label = `${f.label}${f.required ? ' *' : ''}`;
  const input = [styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.card }];
  if (f.type === 'YES_NO')
    return (
      <View style={[styles.inline, { justifyContent: 'space-between' }]}>
        <Text style={{ color: c.text, flex: 1 }}>{label}</Text>
        <Text style={{ color: c.muted }}>{value === true ? JS.yes : value === false ? JS.no : ''}</Text>
        <Switch value={value === true} onValueChange={onChange} disabled={disabled} />
      </View>
    );
  if (f.type === 'CHOICE' || f.type === 'MULTI_CHOICE') {
    const multi = f.type === 'MULTI_CHOICE';
    const chosen: string[] = multi ? (Array.isArray(value) ? (value as string[]) : []) : typeof value === 'string' ? [value] : [];
    return (
      <View style={{ gap: 6 }}>
        <Text style={{ color: c.text }}>{label}</Text>
        <View style={styles.chips}>
          {(f.options ?? []).map((o) => {
            const on = chosen.includes(o);
            return (
              <Pressable
                key={o}
                disabled={disabled}
                accessibilityRole={multi ? 'checkbox' : 'radio'}
                accessibilityState={{ checked: on }}
                onPress={() => onChange(multi ? (on ? chosen.filter((x) => x !== o) : [...chosen, o]) : on ? null : o)}
                style={[styles.option, { borderColor: on ? c.primary : c.border, backgroundColor: on ? c.primarySoft : c.card }]}
              >
                <Text style={{ color: on ? c.primary : c.text, fontWeight: on ? '700' : '400' }}>{o}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }
  const numeric = f.type === 'NUMBER' || f.type === 'AMOUNT';
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: c.text }}>{label}</Text>
      <TextInput
        value={value === undefined || value === null ? '' : String(value)}
        editable={!disabled}
        onChangeText={(v) => onChange(numeric ? (v.trim() === '' ? null : v.replace(/[^0-9.]/g, '')) : v)}
        keyboardType={numeric ? 'decimal-pad' : 'default'}
        placeholder={f.type === 'DATE' ? 'YYYY-MM-DD' : f.type === 'AMOUNT' ? '₹' : ''}
        placeholderTextColor={c.muted}
        style={input}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  qrBack: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 20 },
  qrCard: { borderRadius: 16, padding: 18, gap: 12 },
  qrTitle: { fontSize: 20, fontWeight: '800', textAlign: 'center' },
  qrBox: { alignSelf: 'center', backgroundColor: '#fff', padding: 10, borderRadius: 12 },
  reasonChip: { borderWidth: 1.5, borderRadius: 20, paddingHorizontal: 12, minHeight: 40, justifyContent: 'center' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scroll: { padding: 16, gap: 12, paddingBottom: 60 },
  h1: { fontSize: 20, fontWeight: '800' },
  label: { fontSize: 16, fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  row2: { flexDirection: 'row', gap: 8 },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumb: { width: 84, height: 84, borderRadius: 10, backgroundColor: '#e5e7eb' },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, minHeight: 46 },
  multiline: { minHeight: 90, textAlignVertical: 'top' },
  option: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
});
