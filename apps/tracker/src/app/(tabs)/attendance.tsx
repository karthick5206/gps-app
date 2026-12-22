import { ScrollView, StyleSheet } from 'react-native';
import { AttendanceCard } from '@/components/AttendanceCard';
import { HolidaysCard } from '@/components/HolidaysCard';
import { MonthCalendar } from '@/components/MonthCalendar';
import { RequestsCard } from '@/components/RequestsCard';
import { VisitsCard } from '@/components/VisitsCard';
import { S } from '@/lib/strings';
import { useColors } from '@/lib/theme';

/**
 * Attendance tab, top to bottom: today (coloured card, Check In / Out, selfie, time outside), the ask buttons, leave
 * left, my requests, today's visits (add-on), the month calendar (with PDF) and the coming holidays.
 */
export default function AttendanceTab() {
  const c = useColors();
  return (
    <ScrollView style={{ backgroundColor: c.background }} contentContainerStyle={styles.scroll}>
      <AttendanceCard offText={S.attendanceOff} />
      <RequestsCard />
      <VisitsCard />
      <MonthCalendar />
      <HolidaysCard />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 14, paddingBottom: 24 },
});
