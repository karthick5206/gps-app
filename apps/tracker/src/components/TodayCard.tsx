import {
  AlertTriangle,
  CalendarDays,
  Camera,
  Car,
  Check,
  Circle,
  Clock,
  Coffee,
  Footprints,
  House,
  LogIn,
  LogOut,
  MapPin,
  Moon,
  ScanFace,
  SignalLow,
  Sun,
  Video,
  type LucideIcon,
} from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { CardText, TodayCard as Card, TodayCardTone } from '@/lib/api';
import { languageNow, S } from '@/lib/strings';
import { useColors } from '@/lib/theme';

/**
 * Today card (Option C · modern), drawn from what the server sends (v1.43): a coloured status at the top says if the
 * time is counting, a white panel floats over it with the hours, a bar and "Your day". The words all come from the
 * server, so they change without an app release; only the layout and these icons are in the app.
 */
const ICONS: Record<string, LucideIcon> = { check: Check, walk: Footprints, clock: Clock, moon: Moon, home: House, car: Car, pin: MapPin, login: LogIn, logout: LogOut, camera: Camera, video: Video, face: ScanFace, calendar: CalendarDays, sun: Sun, alert: AlertTriangle, coffee: Coffee, signal: SignalLow };
const TONE: Record<TodayCardTone, string> = { GO: '#0f8a5f', AWAY: '#c2410c', WAIT: '#b45309', OFF: '#334155', HOME: '#5b21b6', FIELD: '#0e7490', LEAVE: '#1d4ed8', HOLIDAY: '#b45309' };
const SOFT: Record<TodayCardTone, [string, string]> = {
  GO: ['#ecfdf5', '#0f766e'],
  AWAY: ['#fff7ed', '#c2410c'],
  WAIT: ['#fffbeb', '#b45309'],
  OFF: ['#f1f5f9', '#334155'],
  HOME: ['#f5f3ff', '#5b21b6'],
  FIELD: ['#ecfeff', '#0e7490'],
  LEAVE: ['#eff6ff', '#1d4ed8'],
  HOLIDAY: ['#fffbeb', '#b45309'],
};
const BAR: Record<string, string> = { WORKED: '#22c55e', AWAY: '#fb923c', WAITING: '#fbbf24' };

/** The text in the app's language, English when the server has none. */
export const say = (t: CardText | null | undefined): string => (t ? (t[languageNow()] ?? t.en) : '');

export function TodayCardView({ card, top, children }: { card: Card; top?: string; children?: ReactNode }) {
  const c = useColors();
  const Icon = ICONS[card.icon] ?? Circle;
  const tone = TONE[card.tone] ?? TONE.OFF;
  const [tagBg, tagFg] = SOFT[card.tagTone ?? card.tone] ?? SOFT.OFF;
  const events = card.events ?? [];
  return (
    <View>
      <View style={[styles.status, { backgroundColor: tone }]} accessibilityRole="summary">
        {top ? <Text style={styles.top}>{top}</Text> : null}
        <View style={styles.row}>
          <View style={styles.icon}>
            <Icon color="#fff" size={24} strokeWidth={2.4} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.title} accessibilityLiveRegion="polite">
              {say(card.title)}
            </Text>
            {card.subtitle ? <Text style={styles.subtitle}>{say(card.subtitle)}</Text> : null}
          </View>
        </View>
      </View>

      <View style={[styles.sheet, { backgroundColor: c.card }]}>
        <View style={styles.bigRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.big, { color: c.text }]}>{say(card.big)}</Text>
            <Text style={[styles.bigLabel, { color: c.muted }]}>{say(card.bigLabel)}</Text>
          </View>
          {card.tag ? (
            <View style={[styles.tag, { backgroundColor: tagBg }]}>
              <Text style={[styles.tagText, { color: tagFg }]}>{say(card.tag)}</Text>
            </View>
          ) : null}
        </View>

        {card.bar ? (
          <View style={[styles.bar, { backgroundColor: c.divider }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {card.bar.map((b, i) => (
              <View key={i} style={{ width: `${Math.max(0, Math.min(100, b.pct))}%`, backgroundColor: BAR[b.kind] ?? BAR.WORKED, height: '100%' }} />
            ))}
          </View>
        ) : null}

        {events.length ? (
          <View style={{ marginTop: 12 }}>
            <View style={styles.dayHead}>
              <Text style={[styles.dayTitle, { color: c.muted }]}>{S.yourDay}</Text>
              {card.moreEvents ? <Text style={[styles.dayTitle, { color: c.muted, fontWeight: '600' }]}>{S.earlierEvents(card.moreEvents)}</Text> : null}
            </View>
            {events.map((e, i) => {
              const EIcon = ICONS[e.icon] ?? Circle;
              const [bg, fg] = SOFT[e.tone ?? 'GO'] ?? SOFT.GO;
              return (
                <View key={`${e.at}-${i}`} style={styles.event}>
                  <View style={[styles.eIcon, { backgroundColor: bg }]}>
                    <EIcon color={fg} size={17} strokeWidth={2.4} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.eTitle, { color: c.text }]}>{say(e.title)}</Text>
                    {e.sub && say(e.sub) ? <Text style={[styles.eSub, { color: c.muted }]}>{say(e.sub)}</Text> : null}
                  </View>
                  <Text style={[styles.eTime, { color: c.muted }]}>{e.time}</Text>
                </View>
              );
            })}
          </View>
        ) : null}

        {children ? <View style={{ marginTop: 14, gap: 8 }}>{children}</View> : null}
      </View>
    </View>
  );
}

/** The big rounded Check In / Check Out button under the card. */
export function CardButton({ title, icon: Icon, onPress, busy }: { title: string; icon: LucideIcon; onPress: () => void; busy?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [styles.cta, { opacity: busy ? 0.6 : pressed ? 0.85 : 1 }]}
    >
      <Icon color="#fff" size={20} strokeWidth={2.4} />
      <Text style={styles.ctaText}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  status: { borderRadius: 22, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 50, gap: 10 },
  top: { color: 'rgba(255,255,255,0.85)', fontSize: 13, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 46, height: 46, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' },
  title: { color: '#fff', fontSize: 20, fontWeight: '800', lineHeight: 25 },
  subtitle: { color: 'rgba(255,255,255,0.92)', fontSize: 14, fontWeight: '600', marginTop: 2 },
  sheet: { borderRadius: 20, marginTop: -36, marginHorizontal: 8, padding: 16, elevation: 4, shadowColor: '#0f1d1b', shadowOpacity: 0.1, shadowRadius: 12, shadowOffset: { width: 0, height: 6 } },
  bigRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  big: { fontSize: 34, fontWeight: '800', letterSpacing: -0.8, lineHeight: 38 },
  bigLabel: { fontSize: 13, fontWeight: '600', marginTop: 2 },
  tag: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6, maxWidth: '48%' },
  tagText: { fontSize: 13, fontWeight: '700', textAlign: 'right' },
  bar: { height: 10, borderRadius: 99, overflow: 'hidden', flexDirection: 'row', marginTop: 14 },
  dayHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  dayTitle: { fontSize: 13, fontWeight: '700' },
  event: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  eIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  eTitle: { fontSize: 15, fontWeight: '600' },
  eSub: { fontSize: 13, marginTop: 1 },
  eTime: { fontSize: 13, fontWeight: '700' },
  cta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: '#0f1d1b', borderRadius: 16, paddingVertical: 15 },
  ctaText: { color: '#fff', fontSize: 17, fontWeight: '800' },
});
