import * as Location from 'expo-location';
import { TriangleAlert } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, Vibration, View } from 'react-native';
import { S } from '@/lib/strings';
import { useColors } from '@/lib/theme';
import { Tracker } from '@/lib/tracking';

/** Hold this long to send: longer than the old round button (2 s) because the bar is on every screen. */
export const SOS_HOLD_MS = 3000;

export type SosPhase = { kind: 'idle' } | { kind: 'holding'; until: number } | { kind: 'sending' } | { kind: 'result'; text: string; ok: boolean };

/** SOS needs at least foreground location permission (ask if missing). */
async function ensureLocationPermission(): Promise<boolean> {
  let perm = await Location.getForegroundPermissionsAsync();
  if (!perm.granted) perm = await Location.requestForegroundPermissionsAsync();
  return perm.granted;
}

const RESULT: Record<string, { text: () => string; ok: boolean }> = {
  sent: { text: () => S.sosSent, ok: true },
  queued: { text: () => S.sosQueued, ok: false },
  rejected: { text: () => S.sosRejected, ok: false },
  stopped: { text: () => S.sosStopped, ok: false },
  no_location: { text: () => S.sosNoLocation, ok: false },
};

/**
 * The native engine takes a fresh fix (up to 15 s, else the last known one), queues it with sos=true and sends it alone
 * at once (kept in the queue if offline). Returns what to tell the person.
 */
async function sendSos(): Promise<{ text: string; ok: boolean }> {
  if (!(await ensureLocationPermission())) return { text: RESULT.no_location.text(), ok: false };
  const r = await Tracker.sendSos().catch(() => 'queued');
  const m = RESULT[r] ?? RESULT.no_location;
  return { text: m.text(), ok: m.ok };
}

/**
 * Red "hold for SOS" bar above the bottom tabs, on every tab. Holding fills it; letting go before 3 s cancels. The
 * full-screen countdown is drawn by SosOverlay from the same phase.
 */
export function SosBar({ phase, onPhase, onDone }: { phase: SosPhase; onPhase: (p: SosPhase) => void; onDone?: () => void }) {
  const c = useColors();
  const progress = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = phase.kind === 'sending';

  const fire = async () => {
    onPhase({ kind: 'sending' });
    Vibration.vibrate(300);
    let result: { text: string; ok: boolean };
    try {
      result = await sendSos();
    } catch {
      result = { text: RESULT.queued.text(), ok: false };
    }
    progress.setValue(0);
    onPhase({ kind: 'result', ...result });
    onDone?.();
  };

  const pressIn = () => {
    if (busy) return;
    Vibration.vibrate(40);
    onPhase({ kind: 'holding', until: Date.now() + SOS_HOLD_MS });
    Animated.timing(progress, { toValue: 1, duration: SOS_HOLD_MS, easing: Easing.linear, useNativeDriver: false }).start();
    timer.current = setTimeout(() => {
      timer.current = null;
      void fire();
    }, SOS_HOLD_MS);
  };

  const pressOut = () => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = null;
    onPhase({ kind: 'idle' });
    Animated.timing(progress, { toValue: 0, duration: 150, useNativeDriver: false }).start();
  };

  const fill = progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });
  return (
    <View style={[styles.wrap, { backgroundColor: c.background }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${S.sos}. ${S.sosHint}`}
        onPressIn={pressIn}
        onPressOut={pressOut}
        style={[styles.bar, { backgroundColor: c.danger }]}
      >
        <Animated.View pointerEvents="none" style={[styles.fill, { width: fill }]} />
        <TriangleAlert color="#ffffff" size={22} strokeWidth={2.4} />
        <Text style={styles.label}>{busy ? S.sosSending : S.sosHoldBar}</Text>
      </Pressable>
    </View>
  );
}

/**
 * Full-screen red countdown while the bar is held, then the result for a few seconds. It never takes touches
 * (pointerEvents none), so the finger stays on the bar and letting go still cancels.
 */
export function SosOverlay({ phase, onPhase }: { phase: SosPhase; onPhase: (p: SosPhase) => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (phase.kind !== 'holding') return;
    const t = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(t);
  }, [phase.kind]);
  useEffect(() => {
    if (phase.kind !== 'result') return;
    const t = setTimeout(() => onPhase({ kind: 'idle' }), 5000);
    return () => clearTimeout(t);
  }, [phase, onPhase]);

  if (phase.kind === 'idle') return null;
  const left = phase.kind === 'holding' ? Math.max(1, Math.ceil((phase.until - now) / 1000)) : 0;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.overlay, { backgroundColor: phase.kind === 'result' && phase.ok ? '#14532d' : '#b71c1c' }]}>
      {phase.kind === 'holding' ? (
        <>
          <Text style={styles.kicker}>{S.sosKeepHolding}</Text>
          <Text style={styles.big}>{S.sosSendingIn}</Text>
          <View style={styles.circle}>
            <Text style={styles.count}>{left}</Text>
          </View>
          <Text style={styles.cancel}>{S.sosLetGo}</Text>
        </>
      ) : phase.kind === 'sending' ? (
        <Text style={styles.big}>{S.sosSending}</Text>
      ) : (
        <Text style={styles.big}>{phase.text}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8 },
  bar: { minHeight: 56, borderRadius: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, overflow: 'hidden' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.3)' },
  label: { color: '#ffffff', fontSize: 16, fontWeight: '800', letterSpacing: 0.5 },
  overlay: { alignItems: 'center', justifyContent: 'center', gap: 22, paddingHorizontal: 28, zIndex: 100, elevation: 100 },
  kicker: { color: '#ffd7d7', fontSize: 14, fontWeight: '700', letterSpacing: 2 },
  big: { color: '#ffffff', fontSize: 28, fontWeight: '800', textAlign: 'center' },
  circle: { width: 200, height: 200, borderRadius: 100, borderWidth: 10, borderColor: '#ff8a80', backgroundColor: '#c62828', alignItems: 'center', justifyContent: 'center' },
  count: { color: '#ffffff', fontSize: 96, fontWeight: '900' },
  cancel: { color: '#ffffff', fontSize: 18, fontWeight: '700' },
});
