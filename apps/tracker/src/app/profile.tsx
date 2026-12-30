import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { WEB_URL } from '@/components/HomeMenu';
import { Button, Row, Section } from '@/components/ui';
import { ProfilePhoto } from '@/components/ProfilePhoto';
import { api, apiBase, ApiError, DEMO_SERVER_URL, type PhoneAttendance } from '@/lib/api';
import { CS, faceEnrol } from '@/lib/checkin';
import { deleteAccount } from '@/lib/control';
import { APP_VERSION } from '@/lib/device';
import { getToken, photoFeatures, store, useStoreVersion } from '@/lib/state';
import { S } from '@/lib/strings';
import { useColors } from '@/lib/theme';

const dateOnly = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** Face check status and (re-)registration, shown only when the company uses face check. */
function FaceSection() {
  const [a, setA] = useState<PhoneAttendance | null>(null);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      void getToken().then((token) => (token ? api.attendance(token) : null)).then((r) => live && r && setA(r)).catch(() => undefined);
      return () => {
        live = false;
      };
    }, []),
  );
  if (!a || (a.identityCheck !== 'FACE' && a.identityCheck !== 'BOTH')) return null;
  const status = a.faceStatus ?? 'NONE';
  return (
    <Section title={CS.myFace}>
      <Row label={CS.myFaceStatus} value={CS.faceStatusText[status] ?? status} chip={status === 'APPROVED' ? 'success' : status === 'NONE' ? 'idle' : 'warn'} />
      <Text style={{ fontSize: 13, opacity: 0.75, paddingVertical: 6 }}>{CS.faceProfileHint}</Text>
      {status !== 'PENDING' ? <Button title={status === 'NONE' ? CS.faceRegister : CS.faceRegisterAgain} variant={status === 'NONE' ? 'primary' : 'outline'} onPress={() => faceEnrol()} /> : null}
    </Section>
  );
}

/** Whose phone this is, the licence, the privacy policy and deleting the account. Sign out / deactivate and language are on the Me tab. */
export default function ProfileScreen() {
  useStoreVersion();
  const c = useColors();
  const session = store.session();
  const [deleting, setDeleting] = useState(false);

  // Asked once, done in the app with the phone's own sign-in (no second code): App Store 5.1.1(v).
  const confirmDelete = () =>
    Alert.alert(S.deleteAccountTitle, S.deleteAccountBody, [
      { text: S.cancel, style: 'cancel' },
      {
        text: S.deleteAccountConfirm,
        style: 'destructive',
        onPress: () => {
          setDeleting(true);
          deleteAccount().catch((e: unknown) => {
            setDeleting(false);
            Alert.alert(S.deleteAccountFailed, e instanceof ApiError ? e.message : String((e as Error)?.message ?? e));
          });
        },
      },
    ]);
  const openWeb = (path: string) => void Linking.openURL(`${WEB_URL}${path}`).catch(() => undefined);

  return (
    <ScrollView style={{ backgroundColor: c.background }} contentContainerStyle={styles.scroll}>
      {session ? (
        <View style={styles.who}>
          {/* Profile photo only while the account's person photos switch is on; otherwise just the initial. */}
          <ProfilePhoto initial={(session.objectName || '#').trim().charAt(0).toUpperCase()} enabled={photoFeatures().personPhotos} />
          <Text style={[styles.name, { color: c.text }]} numberOfLines={2}>
            {session.objectName || `+${session.uniqueId}`}
          </Text>
          {session.companyName ? <Text style={{ color: c.muted, fontSize: 14 }}>{session.companyName}</Text> : null}
        </View>
      ) : null}
      {session ? (
        <Section>
          <Row label={S.trackingFor} value={session.objectName || `+${session.uniqueId}`} />
          <Row label={S.mobile} value={session.mobile || `+${session.uniqueId}`} />
          {session.email ? <Row label={S.email} value={session.email} /> : null}
          {session.accountType ? <Row label={S.accountType} value={S.accountTypes[session.accountType] ?? session.accountType} /> : null}
          <Row label={S.company} value={session.companyName || '—'} />
          {session.trialEndsAt ? (
            <Row label={S.freeTrialUntil} value={dateOnly(session.trialEndsAt)} />
          ) : session.licenceEndsAt ? (
            <Row label={S.licenceUntil} value={dateOnly(session.licenceEndsAt)} />
          ) : null}
        </Section>
      ) : null}

      {session ? <FaceSection /> : null}

      {/* Rare and permanent, so here rather than in the quick menu. Deleted in the app; the web page stays as another way. */}
      {session ? (
        <Pressable
          onPress={confirmDelete}
          disabled={deleting}
          accessibilityRole="button"
          style={({ pressed }) => [styles.deleteButton, { borderColor: c.danger, opacity: pressed || deleting ? 0.6 : 1 }]}
        >
          {deleting ? <ActivityIndicator color={c.danger} /> : <Text style={[styles.deleteText, { color: c.danger }]}>{S.deleteAccount}</Text>}
        </Pressable>
      ) : null}
      <View style={styles.legal}>
        <Text style={[styles.legalLink, { color: c.muted }]} onPress={() => openWeb('/privacy')}>
          {S.privacyPolicy}
        </Text>
        <Text style={[styles.legalLink, { color: c.muted }]} onPress={() => openWeb('/delete-account')}>
          {S.deleteOnWeb}
        </Text>
      </View>
      <View style={[styles.versionRow, { borderColor: c.border }]}>
        <Text style={{ color: c.muted, fontSize: 14 }}>{S.appVersion}</Text>
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }}>{APP_VERSION}</Text>
          <Text style={{ color: c.muted, fontSize: 12 }}>{apiBase().includes(DEMO_SERVER_URL) ? S.demoServer : S.liveServer}</Text>
        </View>
      </View>

    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 14, paddingBottom: 40 },
  who: { alignItems: 'center', gap: 6, paddingVertical: 8 },
  name: { fontSize: 19, fontWeight: '800', textAlign: 'center' },
  deleteButton: { borderWidth: 1, borderRadius: 12, paddingVertical: 14, alignItems: 'center', marginTop: 8 },
  deleteText: { fontSize: 16, fontWeight: '700' },
  legal: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12, columnGap: 20, marginTop: 4 },
  legalLink: { fontSize: 13, textDecorationLine: 'underline' },
  version: { fontSize: 12, textAlign: 'center' },
  versionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 },
});
