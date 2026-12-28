import { Camera, GeoJSONSource, Layer, Map as MapView, type CameraRef } from '@maplibre/maplibre-react-native';
import { useQuery } from '@tanstack/react-query';
import { JOB_CLOSED, JOB_STATUS_LABELS, type JobDto, type JobStaffDto, type JobStatus } from '@veetracer/shared';
import { router } from 'expo-router';
import { HistoryIcon, MapPinIcon, RadioIcon } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button, Card, Text } from '@/components/ui';
import { localToday } from '@/features/attendance/attendance-format';
import { useMapStyle } from '@/features/map/basemap';
import { api } from '@/lib/api';
import { SPACE, useColors } from '@/lib/theme';

/**
 * Admin's day of jobs "by staff": totals, a map with every job (numbered pins by status) and every staff phone where
 * it is now (refreshed every 30 s), the jobs nobody has, then one card per person with their jobs in time order and
 * Live / History buttons. Tapping a job opens its full card (assign, approve, status) underneath.
 */
const STATUS_COLOR: Partial<Record<JobStatus, string>> = { PENDING_APPROVAL: '#d97706', UNASSIGNED: '#64748b', ASSIGNED: '#2563eb', ACCEPTED: '#2563eb', ON_THE_WAY: '#7c3aed', ARRIVED: '#0d9488', IN_PROGRESS: '#0d9488', COMPLETED: '#059669', FAILED: '#e11d48', CANCELLED: '#64748b', REJECTED: '#64748b' };
const LATE = '#e11d48';
const PEOPLE = ['#0f766e', '#7c3aed', '#2563eb', '#c2410c', '#0e7490', '#be185d', '#4d7c0f', '#9333ea'];
const MOVING: JobStatus[] = ['ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'];
const hm = (m: number | null) => {
  if (m == null) return '';
  const h = Math.floor(m / 60);
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};
const initials = (n: string) => n.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
const ago = (iso: string | null) => (iso ? Math.round((Date.now() - Date.parse(iso)) / 60_000) : null);

/** Past its time window (or its day) and not done yet. */
function isLate(j: JobDto, today: string, nowMin: number): boolean {
  if (JOB_CLOSED.includes(j.status) || MOVING.includes(j.status)) return false;
  if (j.day < today) return true;
  return j.day === today && j.windowTo != null && nowMin > j.windowTo;
}

export function StaffDay({ day, jobs, renderJob }: { day: string; jobs: JobDto[]; renderJob: (j: JobDto) => ReactNode }) {
  const { t } = useTranslation();
  const c = useColors();
  const mapStyle = useMapStyle();
  const camera = useRef<CameraRef>(null);
  const [open, setOpen] = useState<string | null>(null);
  const staffQ = useQuery({ queryKey: ['jobs', 'staff'], queryFn: ({ signal }) => api.get<JobStaffDto[]>('/jobs/staff', undefined, signal), refetchInterval: 30_000 });
  const staff = staffQ.data ?? [];
  const today = localToday();
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();

  const all = jobs.filter((j) => !['CANCELLED', 'REJECTED'].includes(j.status));
  const byTime = (a: JobDto, b: JobDto) => (a.windowFrom ?? 9999) - (b.windowFrom ?? 9999) || a.number.localeCompare(b.number);
  const unassigned = all.filter((j) => !j.assigneeId).sort(byTime);
  const people = useMemo(() => {
    const m = new Map<string, { id: string; name: string; jobs: JobDto[] }>();
    for (const j of all) {
      if (!j.assigneeId) continue;
      const p = m.get(j.assigneeId) ?? { id: j.assigneeId, name: j.assigneeName ?? '', jobs: [] };
      p.jobs.push(j);
      m.set(j.assigneeId, p);
    }
    return [...m.values()].map((p) => ({ ...p, jobs: p.jobs.sort(byTime) })).sort((a, b) => a.name.localeCompare(b.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs]);
  const colorOf = (id: string) => PEOPLE[Math.abs([...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 7)) % PEOPLE.length];
  const late = all.filter((j) => isLate(j, today, nowMin)).length;
  const done = all.filter((j) => j.status === 'COMPLETED').length;
  const moving = all.filter((j) => MOVING.includes(j.status)).length;

  // Map: numbered job pins + staff where they are now (only people with jobs that day, or everyone when none).
  const numberOf = new Map(all.slice().sort(byTime).map((j, i) => [j.id, i + 1]));
  const withJobs = new Set(people.map((p) => p.id));
  const shown = staff.filter((s) => s.lat != null && s.lng != null && (withJobs.size === 0 || withJobs.has(s.objectId)));
  const jobPts = all.filter((j) => j.lat != null && j.lng != null);
  const jobFc = { type: 'FeatureCollection' as const, features: jobPts.map((j) => ({ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [j.lng!, j.lat!] }, properties: { n: String(numberOf.get(j.id) ?? ''), color: isLate(j, today, nowMin) ? LATE : (STATUS_COLOR[j.status] ?? '#64748b') } })) };
  const staffFc = { type: 'FeatureCollection' as const, features: shown.map((s) => ({ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [s.lng!, s.lat!] }, properties: { ini: initials(s.name), color: s.stale ? '#94a3b8' : colorOf(s.objectId) } })) };
  const pts = [...jobPts.map((j) => [j.lng!, j.lat!]), ...shown.map((s) => [s.lng!, s.lat!])];
  useEffect(() => {
    if (!pts.length) return;
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const pad = 0.004;
    const b: [number, number, number, number] = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
    const id = setTimeout(() => camera.current?.fitBounds(b, { padding: { top: 30, bottom: 30, left: 30, right: 30 }, duration: 0 }), 300);
    return () => clearTimeout(id);
    // Fit once per day / set of places, not on every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, jobPts.length, shown.length]);

  const where = (s: JobStaffDto | undefined, p: { jobs: JobDto[] }) => {
    const live = p.jobs.find((j) => MOVING.includes(j.status));
    if (live) return live.status === 'ON_THE_WAY' ? t('On the way to {{place}}', { place: live.customerName ?? live.title }) : t('At {{place}}', { place: live.customerName ?? live.title });
    if (!s || s.lat == null) return t('No location from the phone');
    const m = ago(s.lastSeenAt);
    if (s.stale && m != null) return t('Last seen {{n}} min ago', { n: m });
    return t('Seen just now');
  };

  const row = (j: JobDto) => {
    const lateNow = isLate(j, today, nowMin);
    const color = lateNow ? LATE : (STATUS_COLOR[j.status] ?? '#64748b');
    const label = lateNow ? t('Late') : t(JOB_STATUS_LABELS[j.status]);
    return (
      <View key={j.id}>
        <Pressable onPress={() => setOpen(open === j.id ? null : j.id)} accessibilityRole="button" style={styles.row}>
          <View style={[styles.num, { backgroundColor: color }]}>
            <Text size="xs" weight="700" style={{ color: '#fff' }}>{String(numberOf.get(j.id) ?? '')}</Text>
          </View>
          <Text size="xs" tone="muted" style={{ width: 62 }}>{j.windowFrom != null ? hm(j.windowFrom) : t('Any time')}</Text>
          <View style={{ flex: 1 }}>
            <Text size="sm" weight="600" numberOfLines={1}>{j.title}</Text>
            {j.customerName ? <Text size="xs" tone="muted" numberOfLines={1}>{j.customerName}</Text> : null}
          </View>
          <View style={[styles.pill, { backgroundColor: `${color}1a` }]}>
            <Text size="xs" weight="700" style={{ color }}>{label}</Text>
          </View>
        </Pressable>
        {open === j.id ? <View style={{ marginTop: SPACE.xs }}>{renderJob(j)}</View> : null}
      </View>
    );
  };

  const dayStart = new Date(`${day}T00:00:00`).toISOString();
  const dayEnd = day === today ? new Date().toISOString() : new Date(`${day}T23:59:59`).toISOString();

  return (
    <View style={{ gap: SPACE.md }}>
      <View style={styles.sum}>
        {[
          [String(all.length), t('Jobs'), c.foreground],
          [String(done), t('Done'), '#059669'],
          [String(moving), t('Moving'), '#7c3aed'],
          [String(late), t('Late'), late ? LATE : c.mutedForeground],
        ].map(([n, l, col]) => (
          <View key={l} style={[styles.sumBox, { backgroundColor: c.card, borderColor: c.border }]}>
            <Text size="xl" weight="700" style={{ color: col }}>{n}</Text>
            <Text size="xs" tone="muted">{l}</Text>
          </View>
        ))}
      </View>

      {pts.length ? (
        <View style={[styles.mapBox, { borderColor: c.border }]}>
          <MapView style={{ height: 260 }} mapStyle={mapStyle} logo={false} attributionPosition={{ bottom: 4, left: 8 }}>
            <Camera ref={camera} initialViewState={{ center: pts[0] as [number, number], zoom: 12 }} />
            <GeoJSONSource id="day-jobs" data={jobFc}>
              <Layer id="day-jobs-dot" type="circle" paint={{ 'circle-radius': 11, 'circle-color': ['get', 'color'], 'circle-stroke-width': 2, 'circle-stroke-color': '#ffffff' }} />
              <Layer id="day-jobs-n" type="symbol" layout={{ 'text-field': ['get', 'n'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-allow-overlap': true, 'text-ignore-placement': true }} paint={{ 'text-color': '#ffffff' }} />
            </GeoJSONSource>
            <GeoJSONSource id="day-staff" data={staffFc}>
              <Layer id="day-staff-halo" type="circle" paint={{ 'circle-radius': 20, 'circle-color': ['get', 'color'], 'circle-opacity': 0.18 }} />
              <Layer id="day-staff-dot" type="circle" paint={{ 'circle-radius': 14, 'circle-color': ['get', 'color'], 'circle-stroke-width': 3, 'circle-stroke-color': '#ffffff' }} />
              <Layer id="day-staff-ini" type="symbol" layout={{ 'text-field': ['get', 'ini'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-allow-overlap': true, 'text-ignore-placement': true }} paint={{ 'text-color': '#ffffff' }} />
            </GeoJSONSource>
          </MapView>
          <Text size="xs" tone="muted" style={{ padding: SPACE.sm }}>
            {t('Numbers = jobs (colour = status, red = late). Circles with letters = staff where they are now, updated every 30 s.')}
          </Text>
        </View>
      ) : null}

      {unassigned.length ? (
        <Card style={{ gap: SPACE.sm, borderColor: '#fb923c', borderStyle: 'dashed', borderWidth: 1.5 }}>
          <Text weight="700" style={{ color: '#9a3412' }}>{t('{{n}} jobs not assigned', { n: unassigned.length })}</Text>
          <Text size="xs" tone="muted">{t('Tap a job to assign it. The best person is suggested first.')}</Text>
          {unassigned.map(row)}
        </Card>
      ) : null}

      {people.map((p) => {
        const s = staff.find((x) => x.objectId === p.id);
        const pDone = p.jobs.filter((j) => j.status === 'COMPLETED').length;
        const pMoving = p.jobs.filter((j) => MOVING.includes(j.status)).length;
        const pLate = p.jobs.some((j) => isLate(j, today, nowMin));
        const col = colorOf(p.id);
        return (
          <Card key={p.id} style={{ gap: SPACE.sm }}>
            <View style={styles.head}>
              <View style={[styles.av, { backgroundColor: col }]}>
                <Text weight="700" style={{ color: '#fff' }}>{initials(p.name)}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text weight="700">{p.name}</Text>
                <Text size="xs" tone="muted" numberOfLines={1} style={pLate ? { color: LATE } : undefined}>{where(s, p)}</Text>
              </View>
              <View style={[styles.pill, { backgroundColor: pLate ? '#fff1f2' : '#ecfdf5' }]}>
                <Text size="xs" weight="700" style={{ color: pLate ? LATE : '#0f766e' }}>{t('{{done}} of {{n}} done', { done: pDone, n: p.jobs.length })}</Text>
              </View>
            </View>
            <View style={[styles.bar, { backgroundColor: c.border }]}>
              <View style={{ width: `${(pDone / p.jobs.length) * 100}%`, backgroundColor: '#22c55e' }} />
              <View style={{ width: `${(pMoving / p.jobs.length) * 100}%`, backgroundColor: '#a78bfa' }} />
            </View>
            {p.jobs.map(row)}
            <View style={{ flexDirection: 'row', gap: SPACE.sm }}>
              <Button title={t('Live')} icon={RadioIcon} variant="outline" style={{ flex: 1 }} onPress={() => router.push(`/vehicle/${p.id}`)} />
              <Button title={t('History')} icon={HistoryIcon} variant="outline" style={{ flex: 1 }} onPress={() => router.push({ pathname: '/history/[id]', params: { id: p.id, day, playFrom: dayStart, playTo: dayEnd } })} />
            </View>
          </Card>
        );
      })}

      {!people.length && !unassigned.length ? (
        <View style={{ alignItems: 'center', gap: 6, padding: SPACE.lg }}>
          <MapPinIcon color={c.mutedForeground} size={28} />
          <Text tone="muted">{t('No jobs on this day')}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  sum: { flexDirection: 'row', gap: 6 },
  sumBox: { flex: 1, alignItems: 'center', borderWidth: 1, borderRadius: 12, paddingVertical: 8 },
  mapBox: { borderWidth: 1, borderRadius: 14, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  av: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  pill: { borderRadius: 99, paddingHorizontal: 8, paddingVertical: 3 },
  bar: { height: 6, borderRadius: 9, overflow: 'hidden', flexDirection: 'row' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  num: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
});

