import { router } from 'expo-router';
import { Activity, ChevronRight, ExternalLink, Fingerprint, LogOut, PowerOff, ToggleRight, UserRound, Wallet, type LucideIcon } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { appLock, lockName, useAppLock, type LockKind } from '@/lib/applock';
import { confirmDeactivate, openVeetrax } from '@/components/HomeMenu';
import { LanguagePicker } from '@/components/LanguagePicker';
import { Card } from '@/components/ui';
import { APP_VERSION } from '@/lib/device';
import { JS } from '@/lib/jobs';
import { hasFeature, store, useStoreVersion } from '@/lib/state';
import { S } from '@/lib/strings';
import { useColors } from '@/lib/theme';
import { useTrackerStatus } from '@/lib/tracking';

function Item({ icon: Icon, label, sub, danger, onPress, last }: { icon: LucideIcon; label: string; sub?: string; danger?: boolean; onPress: () => void; last?: boolean }) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.item, !last && { borderBottomWidth: 1, borderBottomColor: c.divider }, pressed && { backgroundColor: c.divider }]}
    >
      <Icon color={danger ? c.danger : c.muted} size={20} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.label, { color: danger ? c.danger : c.text }]}>{label}</Text>
        {sub ? <Text style={[styles.sub, { color: c.muted }]}>{sub}</Text> : null}
      </View>
      {danger ? null : <ChevronRight color={c.muted} size={18} />}
    </Pressable>
  );
}

/** Me → Lock app with fingerprint / Face ID. Hidden on phones without one set up. */
function LockRow() {
  const c = useColors();
  const lock = useAppLock();
  const [kind, setKind] = useState<LockKind | null>(lock.kind);
  useEffect(() => {
    void appLock.available().then(setKind);
  }, []);
  if (!kind && !lock.enabled) return null;
  const name = lockName(kind);
  const toggle = async (on: boolean) => {
    if (!(await appLock.setEnabled(on)) && on) Alert.alert('Not turned on', `The ${name} did not confirm. Try again, or check it is set up in the phone settings.`);
  };
  return (
    <Card style={{ paddingVertical: 0, paddingHorizontal: 0 }}>
      <View style={styles.item}>
        <Fingerprint color={c.muted} size={20} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.label, { color: c.text }]}>{`Lock app with ${name}`}</Text>
          <Text style={[styles.sub, { color: c.muted }]}>Opens only after your {name}. Tracking and SOS keep working.</Text>
        </View>
        <Switch value={lock.enabled} onValueChange={(v) => void toggle(v)} trackColor={{ true: c.primary }} />
      </View>
    </Card>
  );
}

/** Me tab: who this phone tracks, language, profile, phone check, features, VeeTrax (own accounts), sign out. */
export default function MeTab() {
  useStoreVersion();
  const c = useColors();
  const [status] = useTrackerStatus();
  const session = store.session();
  const personal = session?.accountType === 'INDIVIDUAL' || session?.accountType === 'FAMILY';
  const name = session?.objectName || (session ? `+${session.uniqueId}` : '');
  const initials = name.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '#';

  return (
    <ScrollView style={{ backgroundColor: c.background }} contentContainerStyle={styles.scroll}>
      <View style={styles.who}>
        <View style={[styles.avatar, { backgroundColor: c.primary }]}>
          <Text style={styles.initials}>{initials}</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.name, { color: c.text }]} numberOfLines={2}>
            {name}
          </Text>
          {session?.companyName && !personal ? <Text style={{ color: c.muted, fontSize: 14 }}>{session.companyName}</Text> : null}
        </View>
      </View>

      <Card style={{ gap: 10 }}>
        <Text style={[styles.section, { color: c.muted }]}>{S.languageTitle}</Text>
        <LanguagePicker />
      </Card>

      <Card style={{ paddingVertical: 0, paddingHorizontal: 0 }}>
        <Item icon={UserRound} label={S.profileTitle} sub={S.profileSub} onPress={() => router.push('/profile')} />
        {!personal && (hasFeature('expenseClaims') || hasFeature('fieldJobs')) ? <Item icon={Wallet} label={JS.expenses} sub={JS.expensesHint} onPress={() => router.push('/expenses')} /> : null}
        <Item icon={Activity} label={S.phoneCheck} sub={S.phoneCheckSub} onPress={() => router.push('/details')} />
        <Item icon={ToggleRight} label={S.featuresTitle} onPress={() => router.push('/features')} last={!personal} />
        {personal ? <Item icon={ExternalLink} label={S.openVeetrax} sub={S.openVeetraxSub} onPress={openVeetrax} last /> : null}
      </Card>

      <LockRow />

      <Card style={{ paddingVertical: 0, paddingHorizontal: 0 }}>
        {/* Both end this phone's session: tracking stops and a new code is needed to come back. */}
        <Item icon={LogOut} danger label={S.signOutShort} onPress={() => confirmDeactivate(status, `${S.signOutShort}?`)} />
        <Item icon={PowerOff} danger label={S.deactivatePhone} onPress={() => confirmDeactivate(status)} last />
      </Card>

      <Text style={[styles.version, { color: c.muted }]}>{`${S.version} ${APP_VERSION}`}</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 16, gap: 14, paddingBottom: 24 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 4 },
  avatar: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  initials: { color: '#ffffff', fontSize: 20, fontWeight: '800' },
  name: { fontSize: 19, fontWeight: '800' },
  section: { fontSize: 13, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 16, paddingVertical: 8 },
  label: { fontSize: 16, fontWeight: '600' },
  sub: { fontSize: 12 },
  version: { fontSize: 12, textAlign: 'center' },
});
