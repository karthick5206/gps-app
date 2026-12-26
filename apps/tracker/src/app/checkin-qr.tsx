import { CameraView, useCameraPermissions } from 'expo-camera';
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/ui';
import { CS, giveResult } from '@/lib/checkin';
import { S } from '@/lib/strings';

/** Scans the rotating Check In QR code on the office screen and hands it back to the Today card. */
export default function CheckInQrScreen() {
  const [permission, requestPermission] = useCameraPermissions();
  const done = useRef(false);

  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) void requestPermission();
  }, [permission]);

  // Leaving without a code (back button) tells the card there is no result.
  useEffect(() => () => giveResult('qr', null), []);

  const scanned = (data: string) => {
    if (done.current || !data.startsWith('VTQR1.')) return;
    done.current = true;
    giveResult('qr', data);
    router.back();
  };

  if (!permission) return <View style={styles.dark} />;
  if (!permission.granted) {
    return (
      <SafeAreaView style={[styles.dark, styles.center]}>
        <Text style={styles.white}>{S.cameraDenied}</Text>
        <Button title={CS.cancel} variant="outline" onPress={() => router.back()} />
      </SafeAreaView>
    );
  }
  return (
    <View style={styles.dark}>
      <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={(r) => scanned(r.data)} />
      <SafeAreaView style={styles.overlay} pointerEvents="box-none">
        <Text style={styles.hint}>{CS.scanHint}</Text>
        <View style={styles.frame} />
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.cancel}>
          <Text style={styles.white}>{CS.cancel}</Text>
        </Pressable>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  dark: { flex: 1, backgroundColor: '#000000' },
  center: { alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'space-between', padding: 24 },
  hint: { color: '#ffffff', fontSize: 16, fontWeight: '600', backgroundColor: 'rgba(0,0,0,0.55)', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, textAlign: 'center' },
  frame: { width: 240, height: 240, borderWidth: 3, borderColor: '#ffffff', borderRadius: 16 },
  cancel: { padding: 14 },
  white: { color: '#ffffff', fontSize: 16, textAlign: 'center' },
});
