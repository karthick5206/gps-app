import { File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { Camera, MapPin, Navigation, Phone, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SignaturePad } from '@/components/SignaturePad';
import { Body, Button, Card, Chip } from '@/components/ui';
import { PICKER_JPEG } from '@/lib/photo-notes';
import { CLOSED, JS, NEXT_STEP, QUEUEABLE, herePosition, jobsApi, jobsCache, queueStep, statusTone, windowText, type Job, type JobField, type JobStatus } from '@/lib/jobs';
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
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [codeSentTo, setCodeSentTo] = useState<string | null | undefined>(undefined);
  const [signing, setSigning] = useState(false);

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
      }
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
      const pos = await herePosition();
      const body = { status, note: why ?? (status === 'COMPLETED' ? note.trim() || null : undefined), lat: pos?.lat ?? null, lng: pos?.lng ?? null, answers: status === 'COMPLETED' ? answers : undefined };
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
      update(await jobsApi.photo(t, job.id, { uri: a.uri, type: a.mimeType || 'image/jpeg', name: 'job.jpg' }, 'PHOTO', pos));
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

  const save = () =>
    run('save', async (t) => {
      const body = { note: note.trim() || null, answers };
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
    const url = Platform.OS === 'ios' ? `http://maps.apple.com/?daddr=${job.lat},${job.lng}` : `google.navigation:q=${job.lat},${job.lng}`;
    Linking.openURL(url).catch(() => Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${job.lat},${job.lng}`));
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

        {working ? (
          <View style={{ gap: 8 }}>
            {job.type.fields.length || proof.note !== 'OFF' ? <Button title={JS.save} variant="outline" onPress={() => void save()} busy={busy === 'save'} disabled={!!busy} /> : null}
            <Button title={JS.step.COMPLETED ?? 'Complete job'} onPress={() => void move('COMPLETED')} busy={busy === 'status:COMPLETED'} disabled={!!busy} />
          </View>
        ) : null}

        {ask ? (
          <Card style={{ gap: 8 }}>
            <Text style={[styles.label, { color: c.text }]}>{ask === 'REJECTED' ? JS.handBackAsk : JS.failAsk}</Text>
            <TextInput value={reason} onChangeText={setReason} multiline maxLength={300} style={[styles.input, styles.multiline, { color: c.text, borderColor: c.border, backgroundColor: c.card }]} />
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
    </KeyboardAvoidingView>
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
