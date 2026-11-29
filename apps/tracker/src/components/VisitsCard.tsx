import { useFocusEffect } from 'expo-router';
import { MapPin } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError, type PhoneVisits, type VisitOutcome } from '@/lib/api';
import { getToken, hasFeature, useStoreVersion } from '@/lib/state';
import { S, serverText } from '@/lib/strings';
import { useColors } from '@/lib/theme';
import { Body, Card, Title } from './ui';

const OUTCOMES: VisitOutcome[] = ['MET', 'NOT_AVAILABLE', 'ORDER', 'OTHER'];
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

/**
 * Today's visits (visitLog add-on): every stop of 10 minutes or more, newest first, with one tap for what happened
 * there. Hidden while the add-on is off or on older servers.
 */
export function VisitsCard() {
  useStoreVersion();
  const c = useColors();
  const on = hasFeature('visitLog');
  const [data, setData] = useState<PhoneVisits | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const token = await getToken();
    if (!token || !on) return;
    const next = await api.visits(token).catch(() => null);
    if (next) setData(next);
  }, [on]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const mark = async (startTime: string, outcome: VisitOutcome) => {
    setBusy(startTime);
    try {
      const token = await getToken();
      if (token) setData(await api.saveVisit(token, { startTime, outcome }));
    } catch (e) {
      Alert.alert(S.visitsTitle, e instanceof ApiError ? serverText(e.message) : String(e));
    } finally {
      setBusy(null);
    }
  };

  if (!on || !data?.enabled) return null;
  return (
    <Card style={{ gap: 12 }}>
      <Title>{S.visitsTitle}</Title>
      {data.visits.length === 0 ? <Body muted>{S.visitsNone}</Body> : null}
      {data.visits.map((v) => (
        <View key={v.startTime} style={[styles.visit, { borderColor: c.border }]}>
          <View style={styles.head}>
            <MapPin color={c.primary} size={18} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.place, { color: c.text }]} numberOfLines={2}>
                {v.address ?? `${v.lat.toFixed(5)}, ${v.lng.toFixed(5)}`}
              </Text>
              <Text style={[styles.when, { color: c.muted }]}>{S.visitWhen(time(v.startTime), time(v.endTime), v.durationMin)}</Text>
            </View>
          </View>
          <View style={styles.chips}>
            {OUTCOMES.map((o) => {
              const selected = v.outcome === o;
              return (
                <Pressable
                  key={o}
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled: busy === v.startTime }}
                  disabled={busy === v.startTime}
                  onPress={() => void mark(v.startTime, o)}
                  style={[styles.chip, { borderColor: selected ? c.primary : c.border, backgroundColor: selected ? c.primary : c.card }]}
                >
                  <Text style={[styles.chipText, { color: selected ? c.primaryText : c.text }]}>{S.visitOutcomes[o]}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  visit: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 10 },
  head: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  place: { fontSize: 15, fontWeight: '700' },
  when: { fontSize: 13 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 40, paddingHorizontal: 12, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  chipText: { fontSize: 14, fontWeight: '700' },
});
