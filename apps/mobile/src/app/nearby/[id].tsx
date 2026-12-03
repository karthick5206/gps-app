import { Camera, GeoJSONSource, Layer, Map } from '@maplibre/maplibre-react-native';
import { useQuery } from '@tanstack/react-query';
import {
  formatDistanceM,
  haversineM,
  NEARBY_CATEGORIES,
  NEARBY_CATEGORY_COLORS,
  NEARBY_CATEGORY_LABELS,
  NEARBY_DEFAULT_CATEGORIES,
  NEARBY_RADII,
  NEARBY_ROAD_MAX,
  NEARBY_VEHICLES_MAX,
  type NearbyCategory,
  type NearbyPlaceDto,
  type NearbyRoadDto,
} from '@veetracer/shared';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { CarIcon, ExternalLinkIcon, MapPinIcon } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, Pressable, ScrollView, View } from 'react-native';
import { EmptyState, ErrorBanner, Pill, Text } from '@/components/ui';
import { liveStore } from '@/features/live/live-store';
import { useLiveVersion } from '@/features/live/use-live';
import { useMapStyle } from '@/features/map/basemap';
import { api, errorMessage } from '@/lib/api';
import { humanize } from '@/lib/format';
import { RADIUS, SPACE, useColors } from '@/lib/theme';

/** Search point rounded to ~100 m, so a moving vehicle does not re-query on every update. */
const roundPt = (v: number) => Math.round(v * 1000) / 1000;
const minutes = (s: number) => (s < 90 ? '1 min' : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);
const ZOOM: Record<number, number> = { 1000: 13.6, 2000: 12.6, 5000: 11.3 };

/** Circle polygon around a point (for the search area). */
function circle(lat: number, lng: number, radiusM: number): GeoJSON.Feature {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * 2 * Math.PI;
    pts.push([lng + (radiusM / (111_320 * Math.cos((lat * Math.PI) / 180))) * Math.sin(a), lat + (radiusM / 111_320) * Math.cos(a)]);
  }
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [pts] }, properties: {} };
}

/**
 * Vehicle → Nearby (same as the web live map's Nearby tab). Places: fuel, hospitals, police, mechanics… from the
 * OpenStreetMap data of our own map. Vehicles: the others on this user's live map (own + shared), nearest first, with
 * road distance and drive time for the nearest few.
 */
export default function NearbyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  const c = useColors();
  useLiveVersion(5000);
  const o = liveStore.get(id);
  const [mode, setMode] = useState<'places' | 'vehicles'>('places');
  if (!o || o.lat === null || o.lng === null) return <EmptyState icon={CarIcon} title={t('No position yet.')} />;
  const centre = { lat: o.lat, lng: o.lng };
  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: `${t('Nearby')} · ${o.plateNumber || o.name}` }} />
      <View style={{ flexDirection: 'row', margin: SPACE.md, padding: 3, borderRadius: RADIUS.md, backgroundColor: c.muted }}>
        {(['places', 'vehicles'] as const).map((m) => (
          <Pressable
            key={m}
            accessibilityRole="tab"
            accessibilityState={{ selected: mode === m }}
            onPress={() => setMode(m)}
            style={{ flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: RADIUS.sm, backgroundColor: mode === m ? c.card : 'transparent' }}
          >
            <Text weight={mode === m ? '600' : '400'} tone={mode === m ? 'default' : 'muted'} size="sm">
              {m === 'places' ? t('Places') : t('Vehicles')}
            </Text>
          </Pressable>
        ))}
      </View>
      {mode === 'places' ? <Places centre={centre} /> : <Vehicles selfId={o.objectId} centre={centre} />}
    </View>
  );
}

function Places({ centre }: { centre: { lat: number; lng: number } }) {
  const { t } = useTranslation();
  const c = useColors();
  const mapStyle = useMapStyle();
  const [categories, setCategories] = useState<NearbyCategory[]>(NEARBY_DEFAULT_CATEGORIES);
  const [radiusM, setRadiusM] = useState<number>(2000);
  const [picked, setPicked] = useState<NearbyPlaceDto | null>(null);
  const point = { lat: roundPt(centre.lat), lng: roundPt(centre.lng) };
  const q = useQuery({
    queryKey: ['nearby-places', point.lat, point.lng, radiusM, [...categories].sort().join(',')],
    enabled: categories.length > 0,
    staleTime: 5 * 60_000,
    queryFn: ({ signal }) => api.get<NearbyPlaceDto[]>('/maps/nearby-places', { lat: point.lat, lng: point.lng, radiusM, categories: categories.join(',') }, signal),
  });
  const places = useMemo(() => (categories.length ? (q.data ?? []) : []), [q.data, categories.length]);
  const title = (p: NearbyPlaceDto) => p.name || t(humanize(p.subclass));
  const toggle = (k: NearbyCategory) => setCategories((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));
  const directions = (p: NearbyPlaceDto) => `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${centre.lat}%2C${centre.lng}%3B${p.lat}%2C${p.lng}`;
  const fc: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: places.map((p) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lng, p.lat] }, properties: { id: p.id, color: NEARBY_CATEGORY_COLORS[p.category], focus: picked?.id === p.id ? 1 : 0 } })),
  };
  const camera = picked ? { center: [picked.lng, picked.lat] as [number, number], zoom: 15.5 } : { center: [centre.lng, centre.lat] as [number, number], zoom: ZOOM[radiusM] ?? 12.6 };

  return (
    <View style={{ flex: 1 }}>
      <Map style={{ height: 230 }} mapStyle={mapStyle} logo={false} attributionPosition={{ bottom: 4, left: 8 }}>
        <Camera center={camera.center} zoom={camera.zoom} duration={400} />
        <GeoJSONSource id="nearby-area" data={circle(centre.lat, centre.lng, radiusM)}>
          <Layer id="nearby-area-fill" type="fill" paint={{ 'fill-color': '#2563eb', 'fill-opacity': 0.06 }} />
          <Layer id="nearby-area-line" type="line" paint={{ 'line-color': '#2563eb', 'line-width': 1.5, 'line-dasharray': [3, 2], 'line-opacity': 0.6 }} />
        </GeoJSONSource>
        <GeoJSONSource id="nearby-places" data={fc}>
          <Layer id="nearby-focus" type="circle" filter={['==', ['get', 'focus'], 1]} paint={{ 'circle-radius': 13, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 3 }} />
          <Layer id="nearby-dot" type="circle" paint={{ 'circle-radius': 6, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 }} />
        </GeoJSONSource>
        <GeoJSONSource id="nearby-self" data={{ type: 'Feature', geometry: { type: 'Point', coordinates: [centre.lng, centre.lat] }, properties: {} }}>
          <Layer id="nearby-self-dot" type="circle" paint={{ 'circle-radius': 8, 'circle-color': c.primary, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 }} />
        </GeoJSONSource>
      </Map>
      <ScrollView contentContainerStyle={{ padding: SPACE.md, gap: SPACE.md, paddingBottom: SPACE.xl }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {NEARBY_CATEGORIES.map((k) => {
            const on = categories.includes(k);
            return (
              <Pressable
                key={k}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                onPress={() => toggle(k)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: RADIUS.full, borderWidth: 1, borderColor: on ? c.primary : c.border, backgroundColor: on ? c.accent : 'transparent' }}
              >
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: NEARBY_CATEGORY_COLORS[k] }} />
                <Text size="sm" weight={on ? '600' : '400'} tone={on ? 'default' : 'muted'}>
                  {t(NEARBY_CATEGORY_LABELS[k])}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text size="sm" tone="muted">
            {t('Within')}
          </Text>
          {NEARBY_RADII.map((r) => (
            <Pressable
              key={r}
              onPress={() => {
                setRadiusM(r);
                setPicked(null);
              }}
              style={{ paddingHorizontal: 12, paddingVertical: 5, borderRadius: RADIUS.sm, backgroundColor: radiusM === r ? c.primary : c.muted }}
            >
              <Text size="sm" weight="600" style={{ color: radiusM === r ? c.primaryForeground : c.foreground }}>
                {formatDistanceM(r)}
              </Text>
            </Pressable>
          ))}
        </View>
        {q.isError && <ErrorBanner message={errorMessage(q.error)} onRetry={() => q.refetch()} />}
        {!categories.length ? (
          <Text tone="muted">{t('Choose what to look for.')}</Text>
        ) : q.isPending ? (
          <ActivityIndicator style={{ margin: SPACE.lg }} />
        ) : !places.length ? (
          <Text tone="muted">{t('Nothing found within {{radius}}. Try a larger distance.', { radius: formatDistanceM(radiusM) })}</Text>
        ) : (
          <View style={{ borderRadius: RADIUS.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.card }}>
            {places.map((p, i) => (
              <Pressable
                key={p.id}
                onPress={() => setPicked(picked?.id === p.id ? null : p)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, padding: SPACE.md, borderTopWidth: i ? 1 : 0, borderColor: c.border, backgroundColor: picked?.id === p.id ? c.muted : 'transparent' }}
              >
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: NEARBY_CATEGORY_COLORS[p.category] }} />
                <View style={{ flex: 1 }}>
                  <Text weight="600" numberOfLines={1}>
                    {title(p)}
                  </Text>
                  <Text size="sm" tone="muted" numberOfLines={1}>
                    {t(NEARBY_CATEGORY_LABELS[p.category])}
                    {p.name ? ` · ${t(humanize(p.subclass))}` : ''}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 2 }}>
                  <Text size="sm" weight="600">
                    {formatDistanceM(p.distanceM)}
                  </Text>
                  <Pressable accessibilityRole="link" hitSlop={8} onPress={() => void Linking.openURL(directions(p))} style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                    <Text size="sm" style={{ color: c.primary }}>
                      {t('Route')}
                    </Text>
                    <ExternalLinkIcon size={12} color={c.primary} />
                  </Pressable>
                </View>
              </Pressable>
            ))}
          </View>
        )}
        <Text size="sm" tone="muted">
          {t('Straight-line distance. Places from OpenStreetMap; some may be missing or out of date.')}
        </Text>
      </ScrollView>
    </View>
  );
}

function Vehicles({ selfId, centre }: { selfId: string; centre: { lat: number; lng: number } }) {
  const { t } = useTranslation();
  const c = useColors();
  const version = useLiveVersion(5000);
  const others = useMemo(
    () =>
      liveStore
        .all()
        .filter((o) => o.objectId !== selfId && o.lat !== null && o.lng !== null && !o.licenceLocked)
        .map((o) => ({ o, distanceM: haversineM(centre, { lat: o.lat!, lng: o.lng! }) }))
        .sort((a, b) => a.distanceM - b.distanceM)
        .slice(0, NEARBY_VEHICLES_MAX),
    [version, selfId, centre.lat, centre.lng], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const nearestIds = others.slice(0, NEARBY_ROAD_MAX).map((x) => x.o.objectId);
  const point = { lat: roundPt(centre.lat), lng: roundPt(centre.lng) };
  const road = useQuery({
    queryKey: ['nearby-road', point.lat, point.lng, nearestIds.join(',')],
    enabled: nearestIds.length > 0,
    staleTime: 60_000,
    retry: false,
    queryFn: () => api.post<NearbyRoadDto[]>('/maps/nearby-road', { lat: point.lat, lng: point.lng, objectIds: nearestIds }),
  });
  const roadOf = new globalThis.Map((road.data ?? []).map((r) => [r.objectId, r]));
  if (!others.length) return <EmptyState icon={CarIcon} title={t('No other vehicles with a position on your map.')} />;
  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: SPACE.md, paddingBottom: SPACE.xl, gap: SPACE.sm }}>
      <View style={{ borderRadius: RADIUS.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.card }}>
        {others.map(({ o, distanceM }, i) => {
          const r = roadOf.get(o.objectId);
          return (
            <Pressable
              key={o.objectId}
              onPress={() => router.push(`/vehicle/${o.objectId}`)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, padding: SPACE.md, borderTopWidth: i ? 1 : 0, borderColor: c.border }}
            >
              <MapPinIcon size={18} color={c.mutedForeground} />
              <View style={{ flex: 1, gap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text weight="600" numberOfLines={1} style={{ flexShrink: 1 }}>
                    {o.plateNumber || o.name}
                  </Text>
                  {o.shared && <Pill label={t('Shared')} color="#0284c7" />}
                </View>
                <Text size="sm" tone="muted" numberOfLines={1}>
                  {o.plateNumber && o.name !== o.plateNumber ? `${o.name} · ` : ''}
                  {t(humanize(o.status ?? 'unknown'))}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text size="sm" weight="600">
                  {formatDistanceM(r ? r.distanceM : distanceM)}
                </Text>
                <Text size="sm" tone="muted">
                  {r ? t('{{time}} by road', { time: minutes(r.durationS) }) : t('straight line')}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      <Text size="sm" tone="muted">
        {road.isPending && nearestIds.length ? t('Working out road distances…') : road.data && !road.data.length ? t('Road distances are not available right now; straight-line distances shown.') : t('Road distance and drive time for the nearest {{n}}; others in a straight line.', { n: NEARBY_ROAD_MAX })}
      </Text>
    </ScrollView>
  );
}
