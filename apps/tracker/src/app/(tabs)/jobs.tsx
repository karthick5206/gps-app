import { router, useFocusEffect } from 'expo-router';
import { Briefcase, ChevronRight, Plus } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Body, Button, Card, Chip } from '@/components/ui';
import { CLOSED, JS, NEXT_STEP, flushSteps, jobsApi, jobsCache, queuedSteps, statusTone, windowText, type Job, type PhoneJobs } from '@/lib/jobs';
import { getToken } from '@/lib/state';
import { serverText } from '@/lib/strings';
import { useColors } from '@/lib/theme';


/** Jobs tab: today's and overdue open jobs first, each with its next step; walk-in jobs with New job. */
export default function JobsScreen() {
  const c = useColors();
  const [data, setData] = useState<PhoneJobs | null>(jobsCache.get());
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [waiting, setWaiting] = useState(0);

  const load = useCallback(async () => {
    const token = await getToken();
    if (!token) return;
    try {
      // Steps saved without signal go first, so the list shows them done.
      await flushSteps(token).catch(() => undefined);
      setWaiting(await queuedSteps());
      const next = await jobsApi.list(token);
      jobsCache.set(next);
      setData(next);
      setError(null);
    } catch (e) {
      setWaiting(await queuedSteps());
      setError(e instanceof Error ? serverText(e.message) : JS.error);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
      const t = setInterval(() => void load(), 60_000);
      return () => clearInterval(t);
    }, [load]),
  );

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  if (!data) {
    return <View style={[styles.center, { backgroundColor: c.background }]}>{error ? <Body muted>{error}</Body> : <ActivityIndicator color={c.primary} />}</View>;
  }
  if (!data.enabled) {
    return (
      <View style={[styles.center, { backgroundColor: c.background }]}>
        <Body muted>{JS.off}</Body>
      </View>
    );
  }

  const open = data.jobs.filter((j) => !CLOSED.includes(j.status));
  const closed = data.jobs.filter((j) => CLOSED.includes(j.status));

  return (
    <ScrollView style={{ backgroundColor: c.background }} contentContainerStyle={styles.scroll} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} colors={[c.primary]} />}>
      {error ? <Body muted>{error}</Body> : null}
      {waiting ? <Chip label={JS.waitingToSend(waiting)} tone="idle" /> : null}
      {data.staffCanCreate ? <Button title={JS.newJob} variant="outline" icon={<Plus color={c.primary} size={18} />} onPress={() => router.push('/job-new')} /> : null}
      {open.length === 0 && closed.length === 0 ? (
        <Card style={{ alignItems: 'center', gap: 8, paddingVertical: 28 }}>
          <Briefcase color={c.muted} size={32} />
          <Body>{JS.none}</Body>
          <Body muted style={{ textAlign: 'center' }}>
            {JS.noneHint}
          </Body>
        </Card>
      ) : null}
      {open.map((j) => (
        <JobRow key={j.id} job={j} today={data.day} />
      ))}
      {closed.length ? <Text style={[styles.section, { color: c.muted }]}>{JS.status.COMPLETED} · {JS.status.FAILED}</Text> : null}
      {closed.map((j) => (
        <JobRow key={j.id} job={j} today={data.day} />
      ))}
    </ScrollView>
  );
}

function JobRow({ job: j, today }: { job: Job; today: string }) {
  const c = useColors();
  const next = NEXT_STEP[j.status];
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/job', params: { id: j.id } })} style={({ pressed }) => [{ opacity: pressed ? 0.85 : 1 }]}>
      <Card style={[styles.row, { borderLeftColor: j.typeColor }]}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[styles.title, { color: c.text }]} numberOfLines={2}>
            {j.title}
          </Text>
          <Text style={{ color: c.muted, fontSize: 13 }}>
            {j.number} · {j.day !== today ? `${j.day} · ` : ''}
            {windowText(j)}
          </Text>
          {j.customerName || j.address ? (
            <Text style={{ color: c.text, fontSize: 14 }} numberOfLines={2}>
              {[j.customerName, j.address].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
          <View style={styles.chips}>
            <Chip label={JS.status[j.status]} tone={statusTone(j.status)} dot />
            {j.late ? <Chip label={JS.late} tone="warn" /> : null}
            {next ? <Text style={{ color: c.primary, fontWeight: '700', fontSize: 13 }}>→ {JS.step[next]}</Text> : null}
          </View>
        </View>
        <ChevronRight color={c.muted} size={20} />
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  scroll: { padding: 16, gap: 12, paddingBottom: 120 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, borderLeftWidth: 5 },
  title: { fontSize: 16, fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  section: { fontSize: 13, fontWeight: '700', marginTop: 8 },
});
