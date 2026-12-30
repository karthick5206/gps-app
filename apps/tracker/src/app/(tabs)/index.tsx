import { router, useFocusEffect } from 'expo-router';
import { CalendarCheck, Camera, ExternalLink, Play, Square, type LucideIcon } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { NeedsAttention, useChecks } from '@/components/ChecksCards';
import { NoticesCard } from '@/components/NoticesCard';
import { DaySummaryCard, WaitingBar } from '@/components/DayExtras';
import { UpdatePrompt } from '@/components/UpdatePrompt';
import { SafeCheckin } from '@/components/SafeCheckin';
import { openVeetrax } from '@/components/HomeMenu';
import { BlinkDot, StatusPulse, type LiveState } from '@/components/StatusPulse';
import { TodayStrip, useTodayAttendance } from '@/components/TodayStrip';
import { TrackerMark } from '@/components/TrackerLogo';
import { Body, Button, Card, HeaderBand, toneColors } from '@/components/ui';
import { beginTracking, isInactive, permissionsReady, recheckInactive, refreshSession, syncStopReason } from '@/lib/control';
import { ago } from '@/lib/format';
import { startPhotoNotes, usePhotoNoteQueue } from '@/lib/photo-notes';
import { hasFeature, photoFeatures, store, useStoreVersion } from '@/lib/state';
import { S } from '@/lib/strings';
import { useColors } from '@/lib/theme';
import { resumeIfWanted, stopTracking, useTrackerStatus } from '@/lib/tracking';

const RECHECK_EVERY_MS = 5 * 60_000;
const LIVE_TONE = { live: 'success', waiting: 'warn', off: 'idle', blocked: 'danger' } as const;

/** Big square shortcut on the home screen (photo note, attendance, open VeeTrax). */
function Action({ icon: Icon, label, sub, onPress }: { icon: LucideIcon; label: string; sub?: string; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={sub ? `${label}. ${sub}` : label}
      onPress={onPress}
      style={({ pressed }) => [styles.action, { backgroundColor: c.card, borderColor: c.border, opacity: pressed ? 0.85 : 1 }]}
    >
      <Icon color={c.primary} size={26} />
      <Text style={[styles.actionLabel, { color: c.primary }]} numberOfLines={2}>
        {label}
      </Text>
      {sub ? (
        <Text style={[styles.actionSub, { color: c.accentText }]} numberOfLines={1}>
          {sub}
        </Text>
      ) : null}
    </Pressable>
  );
}

/**
 * Home tab: tracking status with today's figures, the one thing to fix (if any), big shortcuts and a line on what is
 * shared. SOS is the bar above the tabs; language, profile and sign out are on the Me tab.
 */
export default function HomeScreen() {
  useStoreVersion();
  const c = useColors();
  const [checks, refreshChecks] = useChecks();
  const [status, refreshStatus] = useTrackerStatus();
  const [busy, setBusy] = useState(false);
  const statusRef = useRef(status);
  const today = useTodayAttendance();
  const photoQueue = usePhotoNoteQueue();
  const photoWaiting = photoQueue.pending + photoQueue.failed;
  const features = photoFeatures();
  // Home focus: read /me again (photo switches may have changed); load the photo-note queue (once) and send what is
  // waiting, only while photo notes are on for the account (otherwise the server refuses them with FEATURE_OFF).
  useFocusEffect(
    useCallback(() => {
      refreshSession().catch(() => undefined);
    }, []),
  );
  useEffect(() => {
    if (features.photoNotes) startPhotoNotes().catch(() => undefined);
  }, [features.photoNotes]);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // React to stops decided natively (REVOKED / INVALID → sign out).
  useEffect(() => {
    syncStopReason(status).catch(() => undefined);
  }, [status?.stopReason]);

  // On return to the foreground: restart if wanted but killed; every few minutes: INACTIVE re-check (hourly inside).
  useEffect(() => {
    const slow = setInterval(() => recheckInactive(statusRef.current).catch(() => undefined), RECHECK_EVERY_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      refreshSession().catch(() => undefined);
      resumeIfWanted().then(refreshStatus).catch(() => undefined);
      recheckInactive(statusRef.current).catch(() => undefined);
    });
    return () => (clearInterval(slow), sub.remove());
  }, []);

  const session = store.session();
  // Company phone: "Company – person"; a personal or family phone: just the person.
  const personal = session?.accountType === 'INDIVIDUAL' || session?.accountType === 'FAMILY';
  const whoLine = !personal && session?.companyName && session.objectName ? `${session.companyName} – ${session.objectName}` : session?.objectName || null;
  const blocked = isInactive(status);
  const required = !!status?.required;
  const on = !!status?.running;
  const killed = !!status && status.wanted && !status.running && !status.stopReason && !busy;
  const queued = status?.queueSize ?? 0;
  const trialEnded = !!session?.trialEndsAt && Date.parse(session.trialEndsAt) < Date.now();
  // Running but its points are not getting through: says so instead of a calm "sent 3 h ago".
  const stuck = on && queued > 0 && !!status?.lastError;
  // Privacy hours: running, but nothing is kept or sent until work hours (SOS still works).
  const offDuty = on && !!status?.offDuty;

  const start = async () => {
    if (!(await permissionsReady())) return router.push('/disclosure');
    setBusy(true);
    const r = await beginTracking();
    setBusy(false);
    refreshStatus();
    refreshChecks();
    if (!r.ok) Alert.alert(S.appName, r.message);
  };

  const stop = () =>
    required ? Alert.alert(S.requiredTitle, S.requiredBody) : Alert.alert(S.stopConfirmTitle, S.stopConfirmBody, [
      { text: S.cancel, style: 'cancel' },
      { text: S.stopTracking, style: 'destructive', onPress: () => stopTracking().then(refreshStatus) },
    ]);

  // live = points are getting through; waiting = on but nothing sent yet, or stuck; blocked = switched off by the admin.
  const live: LiveState = blocked ? 'blocked' : !on || offDuty ? 'off' : stuck || !status?.lastUploadAt ? 'waiting' : 'live';
  const tone = toneColors(c, LIVE_TONE[live]);
  const line = !on
    ? S.statusOff
    : offDuty
      ? S.statusOffDuty
      : stuck
      ? S.statusStuck(queued)
      : status?.lastUploadAt
        ? S.statusSent(ago(status.lastUploadAt))
        : S.statusWaiting;
  // What the employer asks at check-in and not done yet: the attendance shortcut says so.
  const attendanceTodo = !!today?.enabled && (today.selfieNeeded || !!today.videoNeeded || today.outings.length > 0);

  return (
    <View style={{ flex: 1, backgroundColor: c.background }}>
      <HeaderBand logo={<TrackerMark size={34} />} title={S.appName} subtitle={whoLine} />
      <ScrollView contentContainerStyle={styles.scroll}>
        <UpdatePrompt />
        <WaitingBar photos={features.photoNotes ? photoWaiting : 0} />
        <NoticesCard />
        {!personal ? <DaySummaryCard a={today} jobsOn={hasFeature('fieldJobs')} /> : null}
        <Card style={[styles.statusCard, { borderColor: on || blocked ? tone.dot : c.border }]}>
          <View style={styles.statusHead}>
            <StatusPulse state={live} size={48} />
            <View style={styles.statusText}>
              <Text style={[styles.statusTitle, { color: on || blocked ? tone.fg : c.text }]} accessibilityLiveRegion="polite">
                {offDuty ? S.offDutyTitle : on ? S.trackingOn : S.trackingOff}
              </Text>
              <View style={styles.lineRow}>
                {on ? <BlinkDot run={live === 'live'} color={tone.dot} /> : null}
                <Body muted style={styles.line}>
                  {line}
                </Body>
              </View>
            </View>
          </View>
          {!personal ? <TodayStrip a={today} /> : null}
          {required ? <Body muted>{S.requiredShort}</Body> : null}
          {on && required ? null : on ? (
            <Button title={S.stopTracking} variant="outline" icon={<Square color={c.primary} size={18} />} onPress={stop} />
          ) : (
            <Button title={S.startTracking} icon={<Play color={c.primaryText} size={18} />} onPress={start} busy={busy} disabled={blocked} />
          )}
        </Card>

        {/* One problem at a time, most serious first; "See all" opens Phone check. */}
        <NeedsAttention checks={checks} blocked={blocked} killed={killed} trialEnded={trialEnded} single />

        {/* Personal / family phones: tell the family in one tap (safeCheckin add-on). */}
        {personal ? <SafeCheckin /> : null}

        <View style={styles.actions}>
          {features.photoNotes ? (
            <Action icon={Camera} label={S.photoNotesTitle} sub={photoWaiting > 0 ? S.photoNotePendingCount(photoWaiting) : undefined} onPress={() => router.navigate('/notes')} />
          ) : null}
          {!personal ? (
            <Action icon={CalendarCheck} label={S.myAttendance} sub={attendanceTodo ? S.attendanceTodo : undefined} onPress={() => router.navigate('/attendance')} />
          ) : (
            <Action icon={ExternalLink} label={S.openVeetrax} onPress={openVeetrax} />
          )}
        </View>

        <Text style={[styles.privacy, { color: c.muted }]}>{personal ? S.privacyPersonal : S.privacyCompany}</Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 14, paddingBottom: 24 },
  statusCard: { borderWidth: 1.5, gap: 14 },
  statusHead: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  statusText: { flex: 1, minWidth: 0, gap: 4 },
  statusTitle: { fontSize: 22, fontWeight: '800' },
  lineRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  line: { flex: 1 },
  actions: { flexDirection: 'row', gap: 12 },
  action: { flex: 1, minHeight: 104, borderWidth: 1, borderRadius: 14, alignItems: 'center', justifyContent: 'center', gap: 6, padding: 10 },
  actionLabel: { fontSize: 15, fontWeight: '700', textAlign: 'center' },
  actionSub: { fontSize: 12, fontWeight: '700' },
  privacy: { fontSize: 12, lineHeight: 18 },
});
