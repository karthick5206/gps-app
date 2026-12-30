import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { InfoSteps } from '@/components/InfoSteps';
import { TrackerMark } from '@/components/TrackerLogo';
import { TrackingScene } from '@/components/TrackingScene';
import { Body, Button, Card, HeaderBand, Title } from '@/components/ui';
import { api, ApiError, currentServerUrl, DEMO_SERVER_URL, NetworkError, setDemoServer, syncServerUrl } from '@/lib/api';
import { APP_VERSION, deviceName } from '@/lib/device';
import { saveActivation } from '@/lib/control';
import { store, useStoreVersion } from '@/lib/state';
import { LanguagePicker } from '@/components/LanguagePicker';
import { S, serverText } from '@/lib/strings';
import { useColors } from '@/lib/theme';
import { Tracker } from '@/lib/tracking';

function errorText(e: unknown): string {
  if (e instanceof ApiError) return serverText(e.message);
  if (e instanceof NetworkError) return S.networkError;
  return e instanceof Error ? e.message : String(e);
}

/** Keeps 10 digits; strips a pasted +91 / 0 prefix. */
function cleanMobile(t: string): string {
  let d = t.replace(/\D/g, '');
  if (d.length > 10 && d.startsWith('91')) d = d.slice(2);
  else if (d.length > 10 && d.startsWith('0')) d = d.slice(1);
  return d.slice(0, 10);
}

export default function ActivateScreen() {
  useStoreVersion();
  const c = useColors();
  const notice = store.notice();
  const [digits, setDigits] = useState('');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [step, setStep] = useState<'mobile' | 'code'>('mobile');
  const [mobile, setMobile] = useState(''); // normalised by the server, e.g. 919876543210
  const [smsSent, setSmsSent] = useState(true);
  const [sentTo, setSentTo] = useState<string[]>([]);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Registered number: its e-mail / name are filled in (same phone) or the e-mail is shown masked; both editable.
  const [registered, setRegistered] = useState(false);
  const [emailHint, setEmailHint] = useState<string | null>(null);
  // "Demo account": activates against the demo server instead of live. The phone keeps the choice.
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    let live = true;
    syncServerUrl().then(() => live && setDemo(currentServerUrl() === DEMO_SERVER_URL));
    return () => {
      live = false;
    };
  }, []);
  const toggleDemo = (next: boolean) => {
    setError(null);
    // State follows the stored address, so the number lookup (keyed on `demo`) runs against the new server.
    setDemoServer(next).then(() => setDemo(currentServerUrl() === DEMO_SERVER_URL), () => undefined);
  };

  useEffect(() => {
    setRegistered(false);
    setEmailHint(null);
    if (!/^\d{10}$/.test(digits)) return;
    let live = true;
    api
      .lookup(`+91${digits}`, Tracker.installId())
      .then((r) => {
        if (!live) return;
        setRegistered(r.registered);
        setEmailHint(r.emailHint);
        // Only fill empty fields: what the user already typed stays.
        if (r.email) setEmail((cur) => cur || r.email!);
        if (r.name) setName((cur) => cur || r.name!);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [digits, demo]);

  const requestCode = async () => {
    if (!/^\d{10}$/.test(digits)) return setError(S.mobileInvalid);
    const mail = email.trim();
    // A registered number keeps its e-mail when the field is left empty.
    if (!mail && !registered) return setError(S.emailRequired);
    if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return setError(S.emailInvalid);
    setBusy(true);
    setError(null);
    try {
      const r = await api.requestCode(`+91${digits}`, mail || undefined, name.trim() || undefined);
      setMobile(r.mobile);
      setSmsSent(r.smsSent);
      setSentTo(r.sentTo ?? []);
      setCode('');
      setStep('code');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    if (!/^\d{6}$/.test(code)) return setError(S.codeInvalid);
    setBusy(true);
    setError(null);
    try {
      const r = await api.verify({ mobile, code, deviceName: deviceName(), appVersion: APP_VERSION, platform: Platform.OS, installId: Tracker.installId() });
      await saveActivation(r);
      // The root layout moves to Home once it has re-rendered signed in (see _layout.tsx).
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const input = [styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.input }];

  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1, backgroundColor: c.background }}>
      {/* The band sits under the (light) status bar icons; the old light screen made them unreadable. */}
      <HeaderBand logo={<TrackerMark size={34} />} title={S.appName}>
        <LanguagePicker onBand />
      </HeaderBand>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {step === 'mobile' ? (
            <View style={[styles.hero, { backgroundColor: c.primary }]}>
              <TrackingScene color="#ffffff" style={{ width: '100%', height: 110 }} />
            </View>
          ) : null}

          {notice ? (
            <Card tone="warn">
              <Body style={{ color: c.accentText, fontWeight: '600' }}>{notice}</Body>
            </Card>
          ) : null}

          <Card>
            <Title>{S.activateTitle}</Title>
            {step === 'mobile' ? (
              <>
                <Body muted>{S.activateIntro}</Body>
                <Text style={[styles.label, { color: c.muted }]}>{S.mobileLabel}</Text>
                <View style={styles.phoneRow}>
                  <View style={[styles.prefix, { borderColor: c.border, backgroundColor: c.primarySoft }]}>
                    <Text style={[styles.prefixText, { color: c.text }]}>+91</Text>
                  </View>
                  <TextInput
                    style={[input, { flex: 1 }]}
                    value={digits}
                    onChangeText={(t) => setDigits(cleanMobile(t))}
                    placeholder={S.mobilePlaceholder}
                    placeholderTextColor={c.muted}
                    keyboardType="phone-pad"
                    autoComplete="tel"
                    maxLength={14}
                    returnKeyType="send"
                    onSubmitEditing={requestCode}
                  />
                </View>
                <Text style={[styles.label, { color: c.muted }]}>{registered ? S.emailLabelRegistered : S.emailLabel}</Text>
                <TextInput
                  style={input}
                  value={email}
                  onChangeText={setEmail}
                  placeholder={S.emailPlaceholder}
                  placeholderTextColor={c.muted}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoComplete="email"
                  autoCorrect={false}
                />
                <Body muted style={{ fontSize: 13 }}>{registered ? (emailHint && !email ? S.emailKeep(emailHint) : S.emailRegisteredHint) : S.emailHint}</Body>
                <Text style={[styles.label, { color: c.muted }]}>{S.nameLabel}</Text>
                <TextInput style={input} value={name} onChangeText={setName} placeholder={S.namePlaceholder} placeholderTextColor={c.muted} autoComplete="name" />
                <View style={styles.demoRow}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[styles.label, { color: c.text, marginTop: 0 }]}>{S.demoAccount}</Text>
                    <Text style={{ color: c.muted, fontSize: 13 }}>{demo ? S.demoHintOn : S.demoHintOff}</Text>
                  </View>
                  <Switch value={demo} onValueChange={toggleDemo} disabled={busy} trackColor={{ true: c.primary }} accessibilityLabel={S.demoAccount} />
                </View>
                <Button title={S.sendCode} onPress={requestCode} busy={busy} />
              </>
            ) : (
              <>
                <Body muted>{smsSent ? S.codeSentSms(mobile) : sentTo.length ? S.codeSentEmail(sentTo) : S.codeNoSms(mobile)}</Body>
                <Text style={[styles.label, { color: c.muted }]}>{S.codeLabel}</Text>
                <TextInput
                  style={[input, styles.code]}
                  value={code}
                  onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
                  placeholder="••••••"
                  placeholderTextColor={c.muted}
                  keyboardType="number-pad"
                  autoComplete="sms-otp"
                  textContentType="oneTimeCode"
                  maxLength={6}
                  autoFocus
                  onSubmitEditing={verify}
                />
                <Button title={S.verify} onPress={verify} busy={busy} />
                {smsSent ? <Body muted>{S.codeHelp}</Body> : null}
                <View style={styles.links}>
                  <Button title={S.resendCode} variant="ghost" onPress={requestCode} disabled={busy} />
                  <Button title={S.changeNumber} variant="ghost" onPress={() => (setStep('mobile'), setError(null))} disabled={busy} />
                </View>
              </>
            )}
            {error ? <Text style={[styles.error, { color: c.danger }]}>{error}</Text> : null}
          </Card>
          {step === 'mobile' ? (
            <Card>
              <InfoSteps steps={S.steps} />
            </Card>
          ) : null}
          <Text style={{ color: c.muted, fontSize: 12, textAlign: 'center', marginTop: 4 }}>{`${S.version} ${APP_VERSION} · ${demo ? S.demoServer : S.liveServer}`}</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 14, paddingBottom: 32 },
  hero: { borderRadius: 12, overflow: 'hidden', paddingVertical: 6 },
  label: { fontSize: 14, fontWeight: '600', marginTop: 4 },
  phoneRow: { flexDirection: 'row', gap: 8 },
  prefix: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, justifyContent: 'center' },
  prefixText: { fontSize: 18, fontWeight: '600' },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, minHeight: 52, fontSize: 18 },
  code: { fontSize: 26, letterSpacing: 10, textAlign: 'center', fontWeight: '700' },
  demoRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 4 },
  links: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  error: { fontSize: 15, fontWeight: '600' },
});
