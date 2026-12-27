import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { CS, faceApi, giveResult } from '@/lib/checkin';
import { getToken } from '@/lib/state';
import { S, serverText } from '@/lib/strings';

const message = (e: unknown) => (e instanceof ApiError ? serverText(e.message) : e instanceof Error ? e.message : String(e));

/**
 * Face photos with the front camera, one step at a time:
 * - enrol: 3 photos (straight, a little left, a little right), sent to the admin for approval.
 * - check: 2 photos (straight, then turned) just before Check In; the result goes back to the Today card as a ticket.
 * The server compares the faces; nothing is compared or kept on the phone.
 */
export default function FaceCheckScreen() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const enrol = mode === 'enrol';
  const steps = enrol ? CS.faceEnrolSteps : CS.faceCheckSteps;
  const camera = useRef<CameraView>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [ready, setReady] = useState(false);
  const [shots, setShots] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [matched, setMatched] = useState(false);
  // Registration starts with a clear notice; nothing is taken until the person agrees.
  const [agreed, setAgreed] = useState(!enrol);
  const gave = useRef(false);

  useEffect(() => {
    if (agreed && permission && !permission.granted && permission.canAskAgain) void requestPermission();
  }, [permission, agreed]);

  useEffect(
    () => () => {
      if (!enrol && !gave.current) giveResult('face', null);
    },
    [enrol],
  );

  const finish = (ticket: string | null) => {
    gave.current = true;
    if (!enrol) giveResult('face', ticket);
    router.back();
  };

  const send = async (uris: string[]) => {
    setSending(true);
    try {
      const token = await getToken();
      if (!token) return finish(null);
      if (enrol) {
        await faceApi.enrol(token, uris);
        Alert.alert(CS.faceEnrolTitle, CS.faceEnrolDone, [{ text: 'OK', onPress: () => finish(null) }]);
        return;
      }
      const r = await faceApi.check(token, uris);
      // The server decides whether a failed match still checks in (the company's rule); the ticket says so.
      if (!r.ok && r.message) {
        Alert.alert(CS.faceNotMatched, serverText(r.message), [
          { text: CS.cancel, style: 'cancel', onPress: () => finish(null) },
          { text: 'Try again', onPress: () => (setShots([]), setSending(false)) },
          ...(r.ticket ? [{ text: 'Continue', onPress: () => finish(r.ticket) }] : []),
        ]);
        return;
      }
      // Say it clearly before going back: the person should know the face check passed.
      setMatched(true);
      setTimeout(() => finish(r.ticket), 1200);
    } catch (e) {
      Alert.alert(enrol ? CS.faceEnrolTitle : CS.faceTitle, message(e));
      setShots([]);
      setSending(false);
    }
  };

  const take = async () => {
    if (!camera.current || sending) return;
    const photo = await camera.current.takePictureAsync({ quality: 0.6, skipProcessing: false }).catch(() => null);
    if (!photo?.uri) return;
    const next = [...shots, photo.uri];
    setShots(next);
    if (next.length >= steps.length) void send(next);
  };

  if (!agreed) {
    return (
      <SafeAreaView style={[styles.dark, styles.consent]}>
        <Text style={styles.title} accessibilityRole="header">{CS.consentTitle}</Text>
        <View style={styles.points}>
          {CS.consentPoints.map((p) => (
            <Text key={p} style={styles.point}>{`•  ${p}`}</Text>
          ))}
        </View>
        <View style={styles.bottom}>
          <Button title={CS.consentAgree} onPress={() => setAgreed(true)} />
          <Button title={CS.consentLater} variant="outline" onPress={() => finish(null)} />
        </View>
      </SafeAreaView>
    );
  }
  if (matched) {
    return (
      <SafeAreaView style={[styles.dark, styles.center, { backgroundColor: '#15803d' }]} accessibilityLiveRegion="assertive">
        <Text style={styles.tick} accessibilityElementsHidden>✓</Text>
        <Text style={styles.title}>{CS.faceMatched}</Text>
        <Text style={styles.white}>{CS.faceMatchedSub}</Text>
      </SafeAreaView>
    );
  }
  if (!permission) return <View style={styles.dark} />;
  if (!permission.granted) {
    return (
      <SafeAreaView style={[styles.dark, styles.center]}>
        <Text style={styles.white}>{S.cameraDenied}</Text>
        <Button title={CS.cancel} variant="outline" onPress={() => finish(null)} />
      </SafeAreaView>
    );
  }
  const step = Math.min(shots.length, steps.length - 1);
  return (
    <View style={styles.dark}>
      <CameraView ref={camera} style={StyleSheet.absoluteFill} facing="front" onCameraReady={() => setReady(true)} />
      <SafeAreaView style={styles.overlay} pointerEvents="box-none">
        <View style={styles.top}>
          <Text style={styles.title}>{enrol ? CS.faceEnrolTitle : CS.faceTitle}</Text>
          <Text style={styles.hint} accessibilityLiveRegion="polite">
            {sending ? CS.faceSending : `${step + 1}/${steps.length}  ${steps[step]}`}
          </Text>
          {enrol && !sending ? <Text style={styles.small}>{CS.faceGood}</Text> : null}
        </View>
        <View style={styles.oval} />
        <View style={styles.bottom}>
          {sending ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <>
              <Button title={CS.faceTake} onPress={() => void take()} disabled={!ready} />
              <Button title={CS.cancel} variant="outline" onPress={() => finish(null)} />
            </>
          )}
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  dark: { flex: 1, backgroundColor: '#000000' },
  center: { alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'space-between' },
  top: { alignItems: 'center', gap: 8, paddingTop: 16, paddingHorizontal: 24 },
  title: { color: '#ffffff', fontSize: 18, fontWeight: '800' },
  hint: { color: '#ffffff', fontSize: 16, fontWeight: '600', backgroundColor: 'rgba(0,0,0,0.55)', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, textAlign: 'center' },
  small: { color: '#ffffff', fontSize: 13, textAlign: 'center', backgroundColor: 'rgba(0,0,0,0.45)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  oval: { width: 230, height: 300, borderRadius: 150, borderWidth: 3, borderColor: 'rgba(255,255,255,0.9)' },
  bottom: { alignSelf: 'stretch', gap: 12, padding: 24 },
  white: { color: '#ffffff', fontSize: 16, textAlign: 'center' },
  consent: { justifyContent: 'center', padding: 24, gap: 20 },
  tick: { color: '#ffffff', fontSize: 72, fontWeight: '800' },
  points: { gap: 12 },
  point: { color: '#ffffff', fontSize: 15, lineHeight: 22 },
});
