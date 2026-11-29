import { ScrollView, StyleSheet } from 'react-native';
import { AttendanceCard } from '@/components/AttendanceCard';
import { S } from '@/lib/strings';
import { useColors } from '@/lib/theme';

/** Attendance tab: today (check-in, outings, selfie / video, time worked). The month calendar comes in step 2. */
export default function AttendanceTab() {
  const c = useColors();
  return (
    <ScrollView style={{ backgroundColor: c.background }} contentContainerStyle={styles.scroll}>
      <AttendanceCard offText={S.attendanceOff} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 14, paddingBottom: 24 },
});
