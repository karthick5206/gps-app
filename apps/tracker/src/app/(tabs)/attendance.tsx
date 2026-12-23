import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { AttendanceCard } from '@/components/AttendanceCard';
import { HolidaysCard } from '@/components/HolidaysCard';
import { MonthCalendar } from '@/components/MonthCalendar';
import { LeaveLeftCard, RequestsCard } from '@/components/RequestsCard';
import { VisitsCard } from '@/components/VisitsCard';
import { S } from '@/lib/strings';
import { useColors } from '@/lib/theme';

/**
 * Attendance tab, top to bottom: today (a card that changes with the day: before the shift, at work, selfie, work from
 * home, leave, holiday), the ask buttons (Leave · Work from home · Permission · More), a waiting request, today's
 * visits (add-on), the month calendar (with PDF), leave left and the next holiday. Pull down to load everything again.
 */
export default function AttendanceTab() {
  const c = useColors();
  const [round, setRound] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const reload = () => {
    setRefreshing(true);
    setRound((n) => n + 1);
    setTimeout(() => setRefreshing(false), 800);
  };
  return (
    <ScrollView
      style={{ backgroundColor: c.background }}
      contentContainerStyle={styles.scroll}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={reload} colors={[c.primary]} tintColor={c.primary} />}
    >
      <View key={round} style={styles.stack}>
        <AttendanceCard offText={S.attendanceOff} />
        <RequestsCard />
        <VisitsCard />
        <MonthCalendar />
        <LeaveLeftCard />
        <HolidaysCard />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 32 },
  stack: { gap: 14 },
});
