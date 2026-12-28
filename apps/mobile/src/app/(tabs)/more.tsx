import { Children, type ReactNode } from 'react';
import Constants from 'expo-constants';
import { DisplaySizeCard } from '@/components/DisplaySizeCard';
import { router, type Href } from 'expo-router';
import { BellRingIcon, BookOpenIcon, Building2Icon, SmartphoneIcon, UsersRoundIcon, ScanFaceIcon, ChevronRightIcon, CpuIcon, FileBarChartIcon, FileCheck2Icon, HexagonIcon, IdCardIcon, ReceiptIndianRupeeIcon, ReceiptIcon, MapPinIcon, TruckIcon, LogOutIcon, ServerIcon, UserIcon, type LucideIcon, ShieldAlertIcon, SparklesIcon, TrophyIcon, BriefcaseIcon,
  CalendarCheckIcon, FuelIcon, BusIcon, CarFrontIcon, CameraIcon, ToggleRightIcon, FilmIcon, LayoutDashboardIcon } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, View, Switch } from 'react-native';
import { BrandLockup } from '@/components/BrandMark';
import { EmergencyAlertsCard } from '@/components/EmergencyAlertsCard';
import { PushTestButton } from '@/components/PushTestButton';
import { SecurityCard } from '@/components/SecurityCard';
import { ThemePicker } from '@/components/ThemePicker';
import { Button, Card, InfoRow, SectionTitle, Text } from '@/components/ui';
import { useAuth } from '@/features/auth/auth';
import { transportRoles } from '@/features/transport/roles';
import { useRealtimeStatus } from '@/features/live/use-live';
import { pushStatus } from '@/features/notifications/push';
import { LanguageChips } from '@/components/LanguageChips';
import { ALL_COMPANIES, PLAY_STORE } from '@veetracer/shared';
import { useDemoServer, useServerUrl } from '@/lib/config';
import { useVoiceAlerts, voiceAlerts } from '@/features/notifications/voice';
import { SPACE, useColors } from '@/lib/theme';

function MenuItem({ icon: Icon, label, href, url, onPress }: { icon: LucideIcon; label: string; href?: Href; url?: string; onPress?: () => void }) {
  const c = useColors();
  return (
    <Pressable onPress={() => (onPress ? onPress() : url ? Linking.openURL(url).catch(() => undefined) : href && router.push(href))} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border }, pressed && { opacity: 0.6 }]}>
      <View style={{ width: 34, height: 34, borderRadius: 8, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center' }}>
        <Icon size={18} color={c.accentForeground} />
      </View>
      <Text weight="500" style={{ flex: 1 }}>{label}</Text>
      <ChevronRightIcon size={18} color={c.mutedForeground} />
    </Pressable>
  );
}

function MenuGroup({ title, children }: { title?: string; children: ReactNode }) {
  const items = Children.toArray(children).filter(Boolean);
  if (!items.length) return null;
  return (
    <>
      {title ? <SectionTitle>{title}</SectionTitle> : null}
      <Card style={{ paddingVertical: 0 }}>{items}</Card>
    </>
  );
}

const CONNECTION_LABEL = { idle: 'Not connected', connecting: 'Connecting…', connected: 'Live', disconnected: 'Reconnecting…' } as const;

export default function MoreScreen() {
  const c = useColors();
  const server = useServerUrl();
  const demoServer = useDemoServer();
  const { t } = useTranslation();
  const { me, signOut, can, companyId } = useAuth();
  const connection = useRealtimeStatus();
  const transport = transportRoles(me);
  const confirmSignOut = () =>
    Alert.alert(t('Sign out?'), t('You will need to sign in again to see your vehicles.'), [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Sign out'), style: 'destructive', onPress: signOut },
    ]);
  return (
    <ScrollView contentContainerStyle={{ padding: SPACE.lg, gap: SPACE.md }}>
      <View style={{ paddingVertical: SPACE.xs }}>
        <BrandLockup size={40} color={c.foreground} sub={t('Version {{version}}', { version: Constants.expoConfig?.version ?? '—' })} />
      </View>
      <Card onPress={() => router.push('/profile')}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md }}>
          <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center' }}>
            <UserIcon size={24} color={c.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text size="lg" weight="700">
              {me?.user.name ?? '—'}
            </Text>
            <Text size="sm" tone="muted">
              {me?.user.email ?? me?.user.mobile ?? ''}
            </Text>
          </View>
          <ChevronRightIcon size={18} color={c.mutedForeground} />
        </View>
      </Card>

      {me?.user.isSuperAdmin && (
        // Super Admin acts in one company at a time (same as the web company switcher).
        <Card onPress={() => router.push('/company')}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md }}>
            <Building2Icon size={22} color={c.primary} />
            <View style={{ flex: 1 }}>
              <Text size="sm" tone="muted">
                {t('Company')}
              </Text>
              <Text weight="700" numberOfLines={1}>
                {companyId === ALL_COMPANIES ? t('All companies') : me.company.name}
              </Text>
            </View>
            <Text size="sm" style={{ color: c.primary }}>
              {t('Switch')}
            </Text>
            <ChevronRightIcon size={18} color={c.mutedForeground} />
          </View>
        </Card>
      )}

      {/* Employee transport self-service for dual-role users (P3): their own commute / driver duty. */}
      <MenuGroup title={t('Employee transport')}>
        {transport.passenger && <MenuItem icon={BusIcon} label={t('My commute')} href="/commute" />}
        {transport.driver && <MenuItem icon={CarFrontIcon} label={t('My transport duty')} href="/duty" />}
      </MenuGroup>

      <MenuGroup title={t('Tracking')}>
        {can('dashboard') && <MenuItem icon={LayoutDashboardIcon} label={t('Dashboard')} href="/dashboard" />}
        {can('parking_mode') && <MenuItem icon={ShieldAlertIcon} label={t('Parking mode')} href="/parking" />}
        {can('live_map') && <MenuItem icon={SparklesIcon} label={t('Ask VeeTrax')} href="/ask" />}
      </MenuGroup>

      <MenuGroup title={t('Video & safety')}>
        {can('video_evidence') && <MenuItem icon={FilmIcon} label={t('Video evidence')} href="/video-evidence" />}
        {can('driver_events') && <MenuItem icon={ScanFaceIcon} label={t('Driver events')} href="/driver-events" />}
      </MenuGroup>

      <MenuGroup title={t('Drivers & Staff')}>
        {can('driver_scores') && <MenuItem icon={TrophyIcon} label={t('Driver scorecard')} href="/driver-scores" />}
        {can('attendance') && <MenuItem icon={CalendarCheckIcon} label={t('Staff attendance')} href="/attendance" />}
        {can('jobs') && <MenuItem icon={BriefcaseIcon} label={t('Field jobs')} href="/jobs" />}
        {can('expense_claims') && !can('jobs') && <MenuItem icon={ReceiptIcon} label={t('Expense claims')} href="/expense-claims" />}
      </MenuGroup>

      <MenuGroup title={t('Costs & Reports')}>
        {can('reports') && <MenuItem icon={FileBarChartIcon} label={t('Reports')} href="/reports" />}
        {can('expenses') && <MenuItem icon={FuelIcon} label={t('Fuel & expenses')} href="/expenses" />}
        {can('photo_notes') && <MenuItem icon={CameraIcon} label={t('Photo notes')} href="/photo-notes" />}
        {can('billing') && !me?.user.isSuperAdmin && <MenuItem icon={ReceiptIndianRupeeIcon} label={t('Licences & invoices')} href="/licences" />}
      </MenuGroup>

      <MenuGroup title={t('Masters')}>
        {can('objects') && <MenuItem icon={TruckIcon} label={t('Vehicles')} href="/manage/vehicles" />}
        {can('devices') && <MenuItem icon={CpuIcon} label={t('Devices')} href="/manage/devices" />}
        {can('drivers') && <MenuItem icon={IdCardIcon} label={t('Drivers')} href="/manage/drivers" />}
        {can('documents') && <MenuItem icon={FileCheck2Icon} label={t('Documents & service')} href="/documents" />}
        {can('geofences') && <MenuItem icon={HexagonIcon} label={t('Geofences')} href="/geofences" />}
        {can('pois') && <MenuItem icon={MapPinIcon} label={t('Points of interest')} href="/pois" />}
        {me && me.company.accountType !== 'BUSINESS' && can('devices', 'create') && <MenuItem icon={UsersRoundIcon} label={t('Family members')} href="/family" />}
      </MenuGroup>

      <MenuGroup title={t('Alert Management')}>
        {can('alert_settings') && <MenuItem icon={BellRingIcon} label={t('Alert settings')} href="/alert-settings" />}
        {/* Company photo switches (person photos, photo notes): administrators. */}
        {can('settings', 'edit') && <MenuItem icon={ToggleRightIcon} label={t('Features')} href="/features" />}
      </MenuGroup>

      <MenuGroup>
        {/* Opens VeeTrax Tracker (its veetrax-tracker:// scheme), else the download page. */}
        <MenuItem icon={SmartphoneIcon} label={t('Track this phone')} onPress={() => Linking.openURL('veetrax-tracker://').catch(() => Linking.openURL(PLAY_STORE.tracker).catch(() => undefined))} />
        {/* Public web page (same content as the PDF emailed on sign-up). */}
        <MenuItem icon={BookOpenIcon} label={t('Getting-started guide')} url={`${server}/guide`} />
      </MenuGroup>

      <SectionTitle>{t('Account')}</SectionTitle>
      <Card style={{ paddingVertical: 0 }}>
        <InfoRow label={t('Company')} value={me?.company.name ?? '—'} />
        <InfoRow label={t('Time zone')} value={me?.company.timezone ?? '—'} />
        <InfoRow label={t('Data access')} value={me?.dataScope === 'ASSIGNED' ? t('Assigned branches / vehicles') : t('Whole company')} />
      </Card>

      <SecurityCard />

      <SectionTitle>{t('Language')}</SectionTitle>
      <Card>
        <LanguageChips />
      </Card>

      <SectionTitle>{t('Display size')}</SectionTitle>
      <DisplaySizeCard />

      <SectionTitle>{t('Appearance')}</SectionTitle>
      <Card style={{ gap: SPACE.sm, paddingVertical: SPACE.xs }}>
        <ThemePicker />
        <Text size="xs" tone="muted" style={{ paddingBottom: SPACE.sm }}>
          {t('Saved to your profile, so the web app uses the same theme.')}
        </Text>
      </Card>

      <SectionTitle>{t('App')}</SectionTitle>
      <Card style={{ paddingVertical: 0 }}>
        <InfoRow label={t('Live connection')} value={t(CONNECTION_LABEL[connection])} />
        <InfoRow label={t('Push alerts')} value={pushStatus ? t(pushStatus) : t('On')} />
        <InfoRow
          label={t('Server')}
          value={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <ServerIcon size={14} color={c.mutedForeground} />
              <Text size="sm">{demoServer ? t('Demo server') : server.replace(/^https?:\/\//, '')}</Text>
            </View>
          }
        />
        <InfoRow label={t('Version')} value={Constants.expoConfig?.version ?? '—'} />
      </Card>
      <PushTestButton />

      <SectionTitle>{t('Voice announcements')}</SectionTitle>
      <VoiceAlertsCard />

      <SectionTitle>{t('Emergency alerts')}</SectionTitle>
      <EmergencyAlertsCard />

      <Button title={t('Sign out')} icon={LogOutIcon} variant="outline" onPress={confirmSignOut} style={{ marginTop: SPACE.md }} />
    </ScrollView>
  );
}

/** Read every new alert aloud through the speaker while the app is open. */
function VoiceAlertsCard() {
  const c = useColors();
  const { t } = useTranslation();
  const on = useVoiceAlerts();
  return (
    <Card style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md }}>
      <View style={{ flex: 1 }}>
        <Text weight="600">{t('Read alerts aloud')}</Text>
        <Text size="sm" tone="muted">
          {t('Every new alert is announced through the speaker while the app is open.')}
        </Text>
      </View>
      <Switch value={on} onValueChange={(v) => voiceAlerts.set(v)} trackColor={{ true: c.primary }} />
    </Card>
  );
}
