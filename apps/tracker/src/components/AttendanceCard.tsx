import * as ImagePicker from 'expo-image-picker';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Camera, CheckCircle2, LogIn, LogOut, MapPinOff, Video } from 'lucide-react-native';
import * as Location from 'expo-location';
import { Alert, AppState, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { wifiName } from '../../modules/veetrax-tracker';
import { Appear, Body, Button, Card, Chip, Title } from '@/components/ui';
import { CardButton, TodayCardView } from '@/components/TodayCard';
import { api, ApiError, type PhoneAttendance, type PunchBody } from '@/lib/api';
import { CS, faceCheck, faceEnrol, scanQr } from '@/lib/checkin';
import { confirmIdentity } from '@/lib/identity';
import { getToken } from '@/lib/state';
import { applyConfig } from '@/lib/tracking';
import { S, serverText } from '@/lib/strings';
import { useColors } from '@/lib/theme';

/** While the app is on screen, so a change by the admin (shift, selfie setting) shows within seconds. */
const REFRESH_MS = 15_000;
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
/** "9:00 am" from minutes after midnight. */
const ampm = (min: number) => {
  const h = Math.floor(min / 60) % 24;
  return `${h % 12 || 12}:${String(min % 60).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};
const clock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
/** "5 h 10 min", "45 min", "9 h". */
const hm = (min: number) => {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
};
/** Today card colours: brand teal by default, purple for work from home, blue for leave, amber for a holiday. */
const WFH_BG = '#5B21B6';
const WFH_SOFT = '#EDE9FE';
const TOUR_BG = '#0E7490';
const LEAVE_BG = '#1D4ED8';
const HOLIDAY_BG = '#B45309';
const HERO_SUB = 'rgba(255,255,255,0.85)';
const HERO_FG_DARK = '#0F172A';
/** An alert whose buttons resolve a value (dismissed = null). */
const ask = <T,>(title: string, text: string, buttons: { text: string; value: T; style?: 'cancel' | 'default' }[]) =>
  new Promise<T | null>((resolve) => Alert.alert(title, text, buttons.map((b) => ({ text: b.text, style: b.style, onPress: () => resolve(b.value) })), { cancelable: true, onDismiss: () => resolve(null) }));
const minOfDay = (iso: string, up = false) => {
  const d = new Date(iso);
  return Math.min(1440, d.getHours() * 60 + d.getMinutes() + (up && d.getSeconds() > 0 ? 1 : 0));
};
const dayOf = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const message = (e: unknown) => (e instanceof ApiError ? serverText(e.message) : e instanceof Error ? e.message : String(e));

/** Today's attendance: check-in time, the questions about time outside, and the selfie if the employer asks for one. */
export function AttendanceCard({ offText }: { offText?: string } = {}) {
  const c = useColors();
  const [a, setA] = useState<PhoneAttendance | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  // Check In away from the work site: the press waiting for a reason.
  const [offsiteBody, setOffsiteBody] = useState<PunchBody | null>(null);
  const [reason, setReason] = useState('');
  // Why early / overtime: the answer, and which periods were already sent.
  const [extra, setExtra] = useState('');
  const [extraSent, setExtraSent] = useState<string[]>([]);

  const refresh = useCallback(async () => {
    const token = await getToken();
    // Older servers: no card. A failed refresh keeps what is shown. The rest of the app doesn't depend on this.
    const next = token ? await api.attendance(token).catch(() => null) : null;
    if (next) setA(next);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void refresh();
    }, REFRESH_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refresh();
    });
    return () => (clearInterval(timer), sub.remove());
  }, [refresh]);

  // Back from the check-in camera: show the new state at once, not at the next refresh.
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const run = async (action: (token: string) => Promise<PhoneAttendance>) => {
    setBusy(true);
    try {
      const token = await getToken();
      if (token) setA(await action(token));
    } catch (e) {
      Alert.alert(S.attendanceTitle, message(e));
      void refresh();
    } finally {
      setBusy(false);
    }
  };

  // Video check-ins happen on their own screen; the card refreshes when it comes back to the foreground or on its timer.
  // Work from home: the check-in is a photo taken wherever the employee works.
  const proof = a?.wfh ? 'PHOTO' : (a?.proof ?? 'PHOTO');
  const recordVideo = () => router.push({ pathname: '/checkin-camera', params: proof === 'PHOTO_AND_VIDEO' ? { auto: '1' } : {} });

  const takeSelfie = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return Alert.alert(S.selfieTitle, S.cameraDenied);
    const shot = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.5, cameraType: ImagePicker.CameraType.front });
    const photo = shot.canceled ? null : shot.assets[0];
    if (photo) await run((token) => api.sendSelfie(token, photo));
  };

  /** Sends the press; not at the work site → offer the QR code and / or sending it for approval. */
  const sendPunch = async (token: string, body: PunchBody): Promise<void> => {
    try {
      setA(await api.punch(token, body));
      // Field force / private modes: tracking starts (or stops) now, not at the next config refresh.
      void api.me(token).then((me) => applyConfig(me.config)).catch(() => undefined);
    } catch (e) {
      if (!(e instanceof ApiError) || (e.code !== 'OFFSITE' && e.code !== 'NOT_AT_SITE')) throw e;
      const qrOn = !!a?.placeProof?.includes('QR') && !body.qr;
      const choice = await ask<'qr' | 'approve' | 'cancel'>(body.kind === 'IN' ? S.checkInButton : S.checkOutButton, message(e), [
        { text: CS.cancel, value: 'cancel', style: 'cancel' },
        ...(qrOn ? [{ text: CS.scanQr, value: 'qr' as const }] : []),
        ...(e.code === 'OFFSITE' && body.kind === 'IN' ? [{ text: CS.sendForApproval, value: 'approve' as const }] : []),
      ]);
      if (choice === 'qr') {
        const qr = await scanQr();
        if (qr) await sendPunch(token, { ...body, qr });
      } else if (choice === 'approve') {
        setReason('');
        setOffsiteBody(body);
      }
    }
  };

  const punch = async (kind: 'IN' | 'OUT') => {
    setBusy(true);
    try {
      const token = await getToken();
      if (!token) return;
      const title = kind === 'IN' ? S.checkInButton : S.checkOutButton;
      if (a?.identityCheck === 'FINGERPRINT' || a?.identityCheck === 'BOTH') {
        const who = await confirmIdentity(kind);
        if (!who.ok) {
          if (who.message) Alert.alert(title, who.message);
          return;
        }
      }
      // Face match: register once (approved by the admin), then 2 photos before every press.
      let faceTicket: string | null = null;
      if (a?.identityCheck === 'FACE' || a?.identityCheck === 'BOTH') {
        if (a.faceStatus === 'PENDING') {
          if ((await ask(CS.faceTitle, CS.facePending, [{ text: CS.cancel, value: false, style: 'cancel' }, { text: 'Continue', value: true }])) !== true) return;
        } else if (a.faceStatus !== 'APPROVED') {
          if ((await ask(CS.faceTitle, CS.faceNeedEnrol, [{ text: CS.cancel, value: false, style: 'cancel' }, { text: CS.faceRegister, value: true }])) === true) faceEnrol();
          return;
        } else {
          faceTicket = await faceCheck();
          if (faceTicket === null) return;
        }
      }
      // Work from home / on tour / field force: anywhere is fine, so a missing location is no reason to stop.
      const anywhere = !!a?.wfh || !!a?.tour || a?.mode === 'FIELD';
      const proofs = a?.placeProof?.length ? a.placeProof : ['GPS'];
      const wifi = !anywhere && proofs.includes('WIFI') ? wifiName() : null;
      // QR code only: scan first.
      let qr: string | null = null;
      if (!anywhere && proofs.length === 1 && proofs[0] === 'QR') {
        qr = await scanQr();
        if (!qr) return;
      }
      const needGps = !anywhere && proofs.includes('GPS') && !qr && !wifi;
      let pos: { lat: number; lng: number; acc: number | null } | null = null;
      const perm = await Location.requestForegroundPermissionsAsync().catch(() => null);
      if (perm?.granted) {
        const fix = await Promise.race([
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }).catch(() => null),
          new Promise<null>((r) => setTimeout(() => r(null), 15_000)),
        ]);
        const last = fix ?? (await Location.getLastKnownPositionAsync({ maxAge: 120_000 }).catch(() => null));
        if (last) pos = { lat: last.coords.latitude, lng: last.coords.longitude, acc: last.coords.accuracy ?? null };
      } else if (needGps && !proofs.includes('QR')) {
        Alert.alert(title, S.locationNeeded);
        return;
      }
      if (!pos && needGps && !proofs.includes('QR')) {
        Alert.alert(title, S.locationFailed);
        return;
      }
      await sendPunch(token, { kind, lat: pos?.lat ?? null, lng: pos?.lng ?? null, accuracyM: pos?.acc ?? null, wifi, qr, faceTicket });
    } catch (e) {
      Alert.alert(kind === 'IN' ? S.checkInButton : S.checkOutButton, message(e));
      void refresh();
    } finally {
      setBusy(false);
    }
  };

  /** Sends the off-site Check In with its reason. */
  const sendOffsite = async () => {
    const body = offsiteBody;
    if (!body || !reason.trim()) return;
    setOffsiteBody(null);
    setBusy(true);
    try {
      const token = await getToken();
      if (token) await sendPunch(token, { ...body, offsiteNote: reason.trim() });
    } catch (e) {
      Alert.alert(S.checkInButton, message(e));
    } finally {
      setBusy(false);
    }
  };

  /** Time before the shift / overtime held back: asks for it as an on duty request (the admin approves). */
  const held = a?.earlyStart && !extraSent.includes(a.earlyStart.from) ? { ...a.earlyStart, title: CS.earlyTitle(hm(a.earlyStart.minutes)) } : a?.overtimeHeld && !extraSent.includes(a.overtimeHeld.from) ? { ...a.overtimeHeld, title: CS.overtimeTitle(hm(a.overtimeHeld.minutes)) } : null;
  const sendExtra = async () => {
    if (!held || !extra.trim()) return;
    setBusy(true);
    try {
      const token = await getToken();
      if (!token) return;
      await api.sendRequest(token, { kind: 'ON_DUTY', fromDay: dayOf(held.from), toDay: dayOf(held.from), fromMin: minOfDay(held.from), toMin: minOfDay(held.to, true), reason: extra.trim() });
      setExtraSent((x) => [...x, held.from]);
      setExtra('');
      Alert.alert(S.attendanceTitle, CS.extraSent);
    } catch (e) {
      Alert.alert(S.attendanceTitle, message(e));
    } finally {
      setBusy(false);
    }
  };

  const punchButtons = a?.checkInButtons ? (
    <View style={{ gap: 6 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy }}
        disabled={busy}
        onPress={() => void punch(a.punchedIn ? 'OUT' : 'IN')}
        style={({ pressed }) => [styles.punch, { backgroundColor: '#ffffff', opacity: busy ? 0.6 : pressed ? 0.85 : 1 }]}
      >
        {a.punchedIn ? <LogOut color={HERO_FG_DARK} size={20} /> : <LogIn color={HERO_FG_DARK} size={20} />}
        <Text style={[styles.punchText, { color: HERO_FG_DARK }]}>{a.punchedIn ? S.checkOutButton : S.checkInButton}</Text>
      </Pressable>
      {a.lastPunchAt ? <Text style={[styles.heroSub, { color: HERO_SUB }]}>{a.punchedIn ? S.checkedInAt(time(a.lastPunchAt), null) : S.checkedOutAt(time(a.lastPunchAt))}</Text> : null}
    </View>
  ) : null;

  const todayText = S.todayLabel(new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }));

  // A day with nothing to record: approved whole-day leave, or a company holiday (Check In still possible on one).
  if (!a?.enabled && (a?.leave || a?.holiday)) {
    return (
      <View style={[styles.hero, { backgroundColor: a.leave ? LEAVE_BG : HOLIDAY_BG }]}>
        <Text style={[styles.heroTop, { color: HERO_SUB }]}>{todayText}</Text>
        <Text style={[styles.heroBig, { color: '#ffffff' }]}>{a.leave ? S.onLeaveToday(a.leave) : S.holidayToday(a.holiday!)}</Text>
        <Text style={[styles.heroSub, { color: HERO_SUB }]}>{S.holidayBody}</Text>
        {a.holiday ? punchButtons : null}
      </View>
    );
  }
  // Attendance tab: says so when the company has not switched attendance on (home shows nothing).
  if (!a?.enabled) return a && offText ? <Card><Body muted>{offText}</Body></Card> : null;
  const out = a.outings[0];
  const shift = a.shiftStartMin !== undefined && a.shiftEndMin !== undefined ? [clock(a.shiftStartMin), clock(a.shiftEndMin)] : null;
  // The server names the place of a Check In; a few names are states, not places ("Inside Away from the work site" read badly).
  const placeLine = (site: string | null) =>
    !site ? S.stateInside : site === 'Away from the work site' ? S.placeAwayApproved : site === 'Work from home' ? S.placeHome : site === 'On tour' ? S.placeTour : site === 'On duty (field)' ? S.placeField : S.placeAt(site);
  // Left for the day: says when instead of where they are now.
  const checkedOut = !!a.lastOut && a.state !== 'INSIDE';
  const shiftLen = a.shiftStartMin !== undefined && a.shiftEndMin !== undefined ? (a.shiftEndMin - a.shiftStartMin + 1440) % 1440 || 1440 : 0;
  const progress = a.firstIn && shiftLen && a.workedMin !== undefined ? { worked: a.workedMin, total: shiftLen, pct: Math.min(1, a.workedMin / shiftLen) } : null;
  const now =
    a.state === 'INSIDE' ? { long: placeLine(a.site), dot: '#86efac' } : a.state === 'OUT' ? { long: S.outsideNow, dot: '#fcd34d' } : a.state === 'NO_SIGNAL' ? { long: S.stateNoSignal, dot: '#cbd5e1' } : null;
  const heroBg = a.wfh ? WFH_BG : a.tour ? TOUR_BG : c.primary;
  // One short line each: when they came (or left), then how much is done and how much is left.
  const big = a.firstIn ? (checkedOut ? S.checkedOutAt(time(a.lastOut!)) : S.atWorkSince(time(a.firstIn))) : a.wfh ? S.wfhCardTitle : a.tour ? S.onTourToday : S.notInYet;
  const sub = a.firstIn
    ? progress
      ? checkedOut
        ? S.workedToday(hm(progress.worked))
        : progress.worked >= progress.total
          ? S.fullDayDone(hm(progress.worked))
          : S.doneToGo(hm(progress.worked), hm(progress.total - progress.worked))
      : (a.site ?? '')
    : a.wfh
      ? S.wfhCardBody
      : a.tour
        ? S.onTourBody
        : S.autoCheckInHint;
  // Before the first check-in: how long until the shift starts, and an empty bar for the day ahead.
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const toStart = a.shiftStartMin !== undefined ? a.shiftStartMin - nowMin : null;
  const before = !a.firstIn && shiftLen ? { starts: toStart !== null && toStart > 0 ? S.startsIn(hm(toStart)) : null, total: hm(shiftLen) } : null;
  return (
    <Card style={styles.card}>
      {a.card ? (
        <TodayCardView card={a.card} top={shift ? `${todayText} · ${S.shiftRange(ampm(a.shiftStartMin!), ampm(a.shiftEndMin!))}` : todayText}>
          {a.wfh && a.selfieNeeded ? <CardButton title={S.selfieButton} icon={Camera} busy={busy} onPress={() => void takeSelfie()} /> : null}
          {a.checkInButtons ? <CardButton title={a.punchedIn ? S.checkOutButton : S.checkInButton} icon={a.punchedIn ? LogOut : LogIn} busy={busy} onPress={() => void punch(a.punchedIn ? 'OUT' : 'IN')} /> : null}
        </TodayCardView>
      ) : (
        <View style={[styles.hero, { backgroundColor: heroBg }]}>
          <View style={styles.heroTopRow}>
            <Text style={[styles.heroTop, { color: HERO_SUB }]}>{todayText}</Text>
            {shift ? (
              <Text style={[styles.heroTop, { color: HERO_SUB }]} accessibilityLabel={S.shiftToday(shift[0], shift[1])}>
                {shift[0]}–{shift[1]}
              </Text>
            ) : null}
          </View>
          <Appear play={!!a.firstIn}>
            <Text style={[styles.heroBig, { color: '#ffffff' }]} accessibilityLiveRegion="polite">
              {big}
            </Text>
          </Appear>
          {sub ? <Text style={[styles.heroSub, { color: HERO_SUB }]}>{sub}</Text> : null}
          {progress ? (
            <View style={[styles.track, { backgroundColor: 'rgba(255,255,255,0.25)' }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <View style={[styles.fill, { width: `${Math.round(progress.pct * 100)}%`, backgroundColor: progress.pct >= 1 ? '#86efac' : '#ffffff' }]} />
            </View>
          ) : null}
          {before ? (
            <>
              <View style={[styles.track, { backgroundColor: 'rgba(255,255,255,0.25)' }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
              <View style={styles.heroTopRow}>
                <Text style={[styles.heroSmall, { color: HERO_SUB }]}>{before.starts ?? ''}</Text>
                <Text style={[styles.heroSmall, { color: HERO_SUB }]}>{S.workedOf('0 min', before.total)}</Text>
              </View>
            </>
          ) : null}
          {now && a.firstIn && !checkedOut ? (
            <View style={styles.nowRow}>
              <View style={[styles.dot, { backgroundColor: now.dot }]} />
              <Text style={[styles.heroSmall, { color: '#ffffff' }]}>{now.long}</Text>
            </View>
          ) : null}
          {/* Work from home: the start selfie is the check-in, so the button sits right here. */}
          {a.wfh && a.selfieNeeded ? (
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void takeSelfie()} style={({ pressed }) => [styles.punch, { backgroundColor: '#ffffff', opacity: busy ? 0.6 : pressed ? 0.85 : 1 }]}>
              <Camera color={WFH_BG} size={20} />
              <Text style={[styles.punchText, { color: WFH_BG }]}>{S.selfieButton}</Text>
            </Pressable>
          ) : null}
          {punchButtons}
        </View>
      )}

      {a.leave ? (
        <View style={styles.done}>
          <Chip label={S.onLeaveHalfToday(a.leave, a.leaveHalf === 'FIRST')} tone="idle" />
        </View>
      ) : null}

      {a.offsiteWaiting && !a.card ? (
        <View style={styles.done}>
          <Chip label={CS.offsiteWaiting} tone="idle" />
        </View>
      ) : null}

      {held ? (
        <View style={[styles.box, { borderColor: c.border, backgroundColor: c.background }]}>
          <Text style={[styles.stepsTitle, { color: c.text }]}>{held.title}</Text>
          <Body style={{ fontSize: 14 }}>{CS.extraHint}</Body>
          <TextInput value={extra} onChangeText={setExtra} maxLength={300} placeholder={CS.extraPlaceholder} placeholderTextColor={c.muted} style={[styles.input, { borderColor: c.border, color: c.text }]} accessibilityLabel={CS.extraPlaceholder} />
          <Button title={CS.send} onPress={() => void sendExtra()} disabled={busy || !extra.trim()} />
        </View>
      ) : null}

      {a.wfh ? (
        <View style={[styles.box, { borderColor: c.border, backgroundColor: c.background }]}>
          <Text style={[styles.stepsTitle, { color: c.text }]}>{S.wfhStepsTitle}</Text>
          {[S.wfhStep1, S.wfhStep2, S.wfhStep3].map((t, i) => (
            <View key={i} style={styles.stepRow}>
              <View style={[styles.stepN, { backgroundColor: WFH_SOFT }]}>
                <Text style={{ color: WFH_BG, fontWeight: '800', fontSize: 13 }}>{i + 1}</Text>
              </View>
              <Body style={{ flex: 1, fontSize: 14 }}>{t}</Body>
            </View>
          ))}
        </View>
      ) : null}

      {(a.selfieAt || a.videoAt) && !a.card ? (
        <View style={styles.done}>
          {a.selfieAt ? <Chip label={S.selfieDone(time(a.selfieAt))} tone="success" dot={<CheckCircle2 color={c.success} size={14} />} /> : null}
          {a.videoAt ? <Chip label={S.videoDone(time(a.videoAt))} tone="success" dot={<CheckCircle2 color={c.success} size={14} />} /> : null}
        </View>
      ) : null}

      {/* What the employer asks for at check-in: a selfie, or the 10-second video (with or without the auto start). */}
      {(proof === 'PHOTO' && a.selfieNeeded && !a.wfh) || (proof !== 'PHOTO' && (a.selfieNeeded || a.videoNeeded)) ? (
        <View style={[styles.box, { backgroundColor: c.primarySoft, borderColor: c.primary }]}>
          <View style={styles.boxHead}>
            {proof === 'PHOTO' ? <Camera color={c.primary} size={22} /> : <Video color={c.primary} size={22} />}
            <Body style={{ flex: 1 }}>{a.wfh ? S.wfhSelfieBody : proof === 'PHOTO' ? S.selfieBody : proof === 'PHOTO_AND_VIDEO' ? S.autoVideoBody : S.videoBody}</Body>
          </View>
          {proof === 'PHOTO' ? (
            <Button title={S.selfieButton} busy={busy} icon={<Camera color={c.primaryText} size={18} />} onPress={() => void takeSelfie()} />
          ) : (
            <Button title={proof === 'PHOTO_AND_VIDEO' ? S.openCamera : S.videoButton} icon={<Video color={c.primaryText} size={18} />} onPress={recordVideo} />
          )}
        </View>
      ) : null}

      {/* Time away from the site during the shift: the person says whether it was for work. */}
      {out ? (
        <View style={[styles.box, { backgroundColor: c.accentSoft, borderColor: c.accent }]}>
          <View style={styles.boxHead}>
            <MapPinOff color={c.accentText} size={22} />
            <Body style={{ flex: 1, color: c.accentText, fontWeight: '600' }}>{S.outingQuestion(time(out.leftAt), out.returnedAt ? time(out.returnedAt) : null, out.site)}</Body>
          </View>
          <TextInput
            value={note}
            onChangeText={setNote}
            maxLength={300}
            placeholder={S.outingNote}
            placeholderTextColor={c.muted}
            style={[styles.input, { borderColor: c.border, color: c.text, backgroundColor: c.input }]}
          />
          <View style={styles.pair}>
            <View style={{ flex: 1 }}>
              <Button
                title={S.outingOfficial}
                busy={busy}
                onPress={() => void run((token) => api.answerOuting(token, { leftAt: out.leftAt, kind: 'OFFICIAL', note: note.trim() || undefined })).then(() => setNote(''))}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                title={S.outingPersonal}
                variant="outline"
                disabled={busy}
                onPress={() => void run((token) => api.answerOuting(token, { leftAt: out.leftAt, kind: 'PERSONAL', note: note.trim() || undefined })).then(() => setNote(''))}
              />
            </View>
          </View>
        </View>
      ) : null}
      <Modal visible={!!offsiteBody} transparent animationType="fade" onRequestClose={() => setOffsiteBody(null)}>
        <View style={styles.backdrop}>
          <View style={[styles.sheet, { backgroundColor: c.card, borderColor: c.border }]}>
            <Title>{CS.offsiteTitle}</Title>
            <Body style={{ fontSize: 14 }}>{CS.offsiteHint}</Body>
            <TextInput value={reason} onChangeText={setReason} maxLength={300} autoFocus placeholder={CS.offsitePlaceholder} placeholderTextColor={c.muted} style={[styles.input, { borderColor: c.border, color: c.text }]} accessibilityLabel={CS.offsitePlaceholder} />
            <View style={styles.pair}>
              <View style={{ flex: 1 }}>
                <Button title={CS.cancel} variant="outline" onPress={() => setOffsiteBody(null)} />
              </View>
              <View style={{ flex: 1 }}>
                <Button title={CS.send} onPress={() => void sendOffsite()} disabled={!reason.trim()} />
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </Card>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 20 },
  sheet: { borderRadius: 14, borderWidth: 1, padding: 18, gap: 12 },
  card: { gap: 12 },
  hero: { borderRadius: 14, padding: 16, gap: 8 },
  heroTopRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  heroTop: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  heroBig: { fontSize: 24, fontWeight: '800' },
  heroSub: { fontSize: 14, fontWeight: '500', lineHeight: 20 },
  heroSmall: { fontSize: 12, fontWeight: '600' },
  punch: { minHeight: 52, borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 4 },
  punchText: { fontSize: 16, fontWeight: '800' },
  stepsTitle: { fontSize: 15, fontWeight: '700' },
  stepRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  stepN: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  shift: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 },
  shiftText: { fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  tiles: { flexDirection: 'row', gap: 10 },
  tile: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, gap: 2, minHeight: 78 },
  tileLabel: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
  tileValue: { fontSize: 20, fontWeight: '800', fontVariant: ['tabular-nums'] },
  tileSub: { fontSize: 13, fontWeight: '600' },
  nowRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  small: { fontSize: 13, lineHeight: 19 },
  progress: { gap: 6 },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 4 },
  progressText: { fontSize: 13, fontWeight: '600' },
  done: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  box: { borderWidth: 1, borderRadius: 10, padding: 12, gap: 10 },
  boxHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, minHeight: 46, fontSize: 15 },
  pair: { flexDirection: 'row', gap: 10 },
});
