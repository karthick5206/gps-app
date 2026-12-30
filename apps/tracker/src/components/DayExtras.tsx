import { router, useFocusEffect } from 'expo-router';
import { CloudOff, Moon } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { PhoneAttendance } from '@/lib/api';
import { hoursText } from '@/lib/day-code';
import { jobsCache, queuedSteps } from '@/lib/jobs';
import { S } from '@/lib/strings';
import { useColors } from '@/lib/theme';
import { Card } from './ui';

const clock = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false }) : null);

/**
 * One orange bar when things are waiting on the phone for signal (job steps and photo notes): they send by
 * themselves, so staff don't do them again.
 */
export function WaitingBar({ photos }: { photos: number }) {
  const c = useColors();
  const [steps, setSteps] = useState(0);
  useFocusEffect(
    useCallback(() => {
      void queuedSteps().then(setSteps, () => setSteps(0));
    }, []),
  );
  const total = steps + photos;
  if (!total) return null;
  const parts = [steps ? S.waitJobSteps(steps) : null, photos ? S.waitPhotoNotes(photos) : null].filter(Boolean).join(', ');
  return (
    <View style={[styles.bar, { backgroundColor: c.accentSoft, borderColor: c.accent }]} accessibilityLiveRegion="polite">
      <CloudOff color={c.accentText} size={20} />
      <Text style={{ flex: 1, color: c.accentText, fontSize: 14, fontWeight: '600' }}>{S.waitingToSendBar(total, parts)}</Text>
    </View>
  );
}

/**
 * End of the day (checked out with the buttons, or past the shift end with time worked): hours, in / out and today's
 * jobs, so staff see their day at a glance. Hidden while the day is still running.
 */
export function DaySummaryCard({ a, jobsOn }: { a: PhoneAttendance | null; jobsOn: boolean }) {
  const c = useColors();
  if (!a?.enabled || !a.workedMin) return null;
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const ended = a.checkInButtons ? !a.punchedIn && !!a.lastOut : a.shiftEndMin !== undefined && nowMin > a.shiftEndMin && a.state !== 'INSIDE';
  if (!ended) return null;
  const jobs = jobsOn ? (jobsCache.get()?.jobs ?? []) : [];
  const today = jobsCache.get()?.day;
  const done = jobs.filter((j) => j.status === 'COMPLETED' && j.day === today).length;
  const tiles: [string, string][] = [
    [hoursText(a.workedMin), S.sumWorked],
    [[clock(a.firstIn), clock(a.lastOut)].filter(Boolean).join(' – ') || '—', S.sumInOut],
  ];
  if (jobsOn) tiles.push([String(done), S.sumJobsDone]);
  if (a.outings.length) tiles.push([String(a.outings.length), S.sumOutings]);
  const next = jobs.filter((j) => j.day > (today ?? '') && ['ASSIGNED', 'ACCEPTED'].includes(j.status)).sort((x, y) => x.day.localeCompare(y.day) || (x.windowFrom ?? 9999) - (y.windowFrom ?? 9999))[0];
  return (
    <Card style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={[styles.icon, { backgroundColor: c.primarySoft }]}>
          <Moon color={c.primary} size={20} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontSize: 18, fontWeight: '800' }}>{S.daySummaryTitle}</Text>
          <Text style={{ color: c.muted, fontSize: 13 }}>{S.daySummarySub}</Text>
        </View>
      </View>
      <View style={styles.tiles}>
        {tiles.map(([v, l]) => (
          <View key={l} style={[styles.tile, { backgroundColor: c.background }]}>
            <Text style={{ color: c.text, fontSize: 17, fontWeight: '800' }}>{v}</Text>
            <Text style={{ color: c.muted, fontSize: 12 }}>{l}</Text>
          </View>
        ))}
      </View>
      {next ? (
        <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/job', params: { id: next.id } })}>
          <Text style={{ color: c.primary, fontSize: 14, fontWeight: '700' }}>{S.nextJobLine(next.customerName || next.title, next.day)}</Text>
        </Pressable>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 14, padding: 12 },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { flexGrow: 1, minWidth: '45%', borderRadius: 12, padding: 10, gap: 2 },
});
