import { Stack, useFocusEffect } from 'expo-router';
import { CheckCircle2, XCircle } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { describeRequest, RequestRow } from '@/components/RequestsCard';
import { Body, Card } from '@/components/ui';
import { api, type PhoneRequests } from '@/lib/api';
import { getToken } from '@/lib/state';
import { S } from '@/lib/strings';
import { useColors } from '@/lib/theme';

const RECENT_MS = 3 * 86_400_000;

/** All my requests: the latest decision on top, then waiting ones (can be cancelled), then decided ones with the note. */
export default function RequestsScreen() {
  const c = useColors();
  const [data, setData] = useState<PhoneRequests | null>(null);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        const token = await getToken();
        if (!token) return;
        const next = await api.requests(token).catch(() => null);
        if (next) setData(next);
      })();
    }, []),
  );

  if (!data) {
    return (
      <View style={[styles.center, { backgroundColor: c.background }]}>
        <Stack.Screen options={{ title: S.allRequests }} />
        <ActivityIndicator color={c.primary} />
      </View>
    );
  }

  const waiting = data.requests.filter((r) => r.status === 'PENDING');
  const decided = data.requests.filter((r) => r.status !== 'PENDING').sort((a, b) => (b.decidedAt ?? b.createdAt).localeCompare(a.decidedAt ?? a.createdAt));
  const latest = decided.find((r) => (r.status === 'APPROVED' || r.status === 'REJECTED') && r.decidedAt && Date.now() - Date.parse(r.decidedAt) < RECENT_MS);
  const ok = latest?.status === 'APPROVED';

  return (
    <ScrollView style={{ backgroundColor: c.background }} contentContainerStyle={styles.scroll}>
      <Stack.Screen options={{ title: S.allRequests }} />
      {latest ? (
        <View style={[styles.banner, { backgroundColor: ok ? c.successSoft : c.dangerSoft, borderColor: ok ? c.success : c.danger }]}>
          {ok ? <CheckCircle2 color={c.success} size={22} /> : <XCircle color={c.danger} size={22} />}
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.bannerTitle, { color: ok ? c.successText : c.dangerText }]}>{S.requestDecided(describeRequest(latest).what, ok)}</Text>
            <Text style={{ color: ok ? c.successText : c.dangerText, fontSize: 14 }}>
              {describeRequest(latest).when}
              {latest.decisionNote ? `. ${S.adminNote(latest.decisionNote)}` : ''}
            </Text>
          </View>
        </View>
      ) : null}

      <Text style={[styles.section, { color: c.muted }]}>{S.waitingHeader}</Text>
      <Card style={{ gap: 10 }}>{waiting.length ? waiting.map((r) => <RequestRow key={r.id} r={r} today={data.today} onChange={setData} />) : <Body muted>{S.noRequests}</Body>}</Card>

      {decided.length ? (
        <>
          <Text style={[styles.section, { color: c.muted }]}>{S.decidedHeader}</Text>
          <Card style={{ gap: 10 }}>
            {decided.map((r) => (
              <RequestRow key={r.id} r={r} today={data.today} onChange={setData} />
            ))}
          </Card>
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scroll: { padding: 16, gap: 10, paddingBottom: 32 },
  banner: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', borderWidth: 1, borderRadius: 12, padding: 12 },
  bannerTitle: { fontSize: 15, fontWeight: '800' },
  section: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 6 },
});
