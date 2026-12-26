import { Briefcase, CalendarDays, Camera, House, UserRound, type LucideIcon } from 'lucide-react-native';
import { useState } from 'react';
import { View, type ColorValue } from 'react-native';
import { BottomTabBar, Tabs } from 'expo-router/tabs';
import { SosBar, SosOverlay, type SosPhase } from '@/components/SosBar';
import { JS } from '@/lib/jobs';
import { hasFeature, photoFeatures, store, useStoreVersion } from '@/lib/state';
import { S } from '@/lib/strings';
import { useColors } from '@/lib/theme';

const icon = (Icon: LucideIcon) =>
  function TabIcon({ color, size, focused }: { color: ColorValue; size: number; focused: boolean }) {
    return <Icon color={color as string} size={size} strokeWidth={focused ? 2.4 : 2} />;
  };

/**
 * Bottom tabs: Home · Attendance · Notes · Me, with the hold-for-SOS bar above them on every tab. Personal and family
 * accounts have no attendance; Notes shows only while photo notes are on for the account.
 */
export default function TabsLayout() {
  useStoreVersion();
  const c = useColors();
  const [sos, setSos] = useState<SosPhase>({ kind: 'idle' });
  const session = store.session();
  const personal = session?.accountType === 'INDIVIDUAL' || session?.accountType === 'FAMILY';
  const notes = photoFeatures().photoNotes;
  const jobs = !personal && hasFeature('fieldJobs');

  return (
    <View style={{ flex: 1 }}>
      <Tabs
        tabBar={(props) => (
          <View>
            <SosBar phase={sos} onPhase={setSos} />
            <BottomTabBar {...props} />
          </View>
        )}
        screenOptions={{
          tabBarActiveTintColor: c.primary,
          tabBarInactiveTintColor: c.muted,
          tabBarStyle: { backgroundColor: c.card, borderTopColor: c.border, minHeight: 60 },
          tabBarLabelStyle: { fontSize: 12, fontWeight: '700' },
          headerStyle: { backgroundColor: c.header },
          headerTintColor: c.headerText,
          headerTitleStyle: { fontWeight: '700', fontSize: 18 },
          headerShadowVisible: false,
          sceneStyle: { backgroundColor: c.background },
        }}
      >
        <Tabs.Screen name="index" options={{ title: S.tabHome, headerShown: false, tabBarIcon: icon(House) }} />
        <Tabs.Screen name="attendance" options={{ title: S.myAttendance, tabBarLabel: S.tabAttendance, href: personal ? null : undefined, tabBarIcon: icon(CalendarDays) }} />
        <Tabs.Screen name="jobs" options={{ title: JS.title, tabBarLabel: JS.tab, href: jobs ? undefined : null, tabBarIcon: icon(Briefcase) }} />
        <Tabs.Screen name="notes" options={{ title: S.photoNotesTitle, tabBarLabel: S.tabNotes, href: notes ? undefined : null, tabBarIcon: icon(Camera) }} />
        <Tabs.Screen name="me" options={{ title: S.tabMe, tabBarIcon: icon(UserRound) }} />
      </Tabs>
      <SosOverlay phase={sos} onPhase={setSos} />
    </View>
  );
}
