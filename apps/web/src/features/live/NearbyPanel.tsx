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
  type LiveObject,
  type NearbyCategory,
  type NearbyPlaceDto,
  type NearbyRoadDto,
} from '@veetracer/shared';
import type { Map as MlMap } from 'maplibre-gl';
import { ExternalLinkIcon, MapPinIcon, ShareIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FormError } from '@/components/form-error';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { api, errorMessage } from '@/lib/api';
import { humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import { liveStore } from './live-store';
import { NearbyLayer } from './map/layers/nearby-layer';
import { useLiveVersion } from './use-live';

/** Search point rounded to ~100 m, so a moving vehicle does not re-query on every update. */
const roundPt = (v: number) => Math.round(v * 1000) / 1000;
const minutes = (s: number) => (s < 90 ? '1 min' : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);

/**
 * Live map → vehicle → Nearby. Places: fuel, hospitals, police, mechanics… from the OpenStreetMap data of our own map
 * (drawn on the map while open). Vehicles: the others on this live map (own + shared), nearest first, with road
 * distance and drive time for the nearest few.
 */
export function NearbyPanel({ object, map, onPickObject }: { object: LiveObject; map: MlMap | null; onPickObject?: (objectId: string) => void }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'places' | 'vehicles'>('places');
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="tablist" aria-label={t('Nearby')}>
        {(['places', 'vehicles'] as const).map((m) => (
          <button
            key={m}
            role="tab"
            aria-selected={mode === m}
            className={cn('rounded-md px-2 py-1 text-xs font-medium', mode === m ? 'bg-card shadow-xs' : 'text-muted-foreground')}
            onClick={() => setMode(m)}
          >
            {m === 'places' ? t('Places') : t('Vehicles')}
          </button>
        ))}
      </div>
      {object.lat === null || object.lng === null ? (
        <p className="text-sm text-muted-foreground">{t('No position yet.')}</p>
      ) : mode === 'places' ? (
        <NearbyPlaces centre={{ lat: object.lat, lng: object.lng }} map={map} />
      ) : (
        <NearbyVehicles object={object} centre={{ lat: object.lat, lng: object.lng }} onPickObject={onPickObject} />
      )}
    </div>
  );
}

function NearbyPlaces({ centre, map }: { centre: { lat: number; lng: number }; map: MlMap | null }) {
  const { t } = useTranslation();
  const [categories, setCategories] = useState<NearbyCategory[]>(NEARBY_DEFAULT_CATEGORIES);
  const [radiusM, setRadiusM] = useState<number>(2000);
  const [picked, setPicked] = useState<string | null>(null);
  const point = { lat: roundPt(centre.lat), lng: roundPt(centre.lng) };
  const q = useQuery({
    queryKey: ['nearby-places', point.lat, point.lng, radiusM, [...categories].sort().join(',')],
    enabled: categories.length > 0,
    staleTime: 5 * 60_000,
    queryFn: ({ signal }) => api.get<NearbyPlaceDto[]>('/maps/nearby-places', { lat: point.lat, lng: point.lng, radiusM, categories: categories.join(',') }, signal),
  });
  const places = useMemo(() => (categories.length ? (q.data ?? []) : []), [q.data, categories.length]);

  const describe = (p: NearbyPlaceDto) => ({
    title: p.name || t(humanize(p.subclass)),
    detail: `${t(NEARBY_CATEGORY_LABELS[p.category])}${p.name ? ` · ${t(humanize(p.subclass))}` : ''} · ${formatDistanceM(p.distanceM)}`,
  });
  const describeRef = useRef(describe);
  describeRef.current = describe;

  // Map layer while the Places view is open.
  const layer = useRef<NearbyLayer | null>(null);
  useEffect(() => {
    if (!map) return;
    const l = new NearbyLayer(map, (p) => describeRef.current(p), (p) => setPicked(p.id));
    layer.current = l;
    return () => {
      l.destroy();
      layer.current = null;
    };
  }, [map]);
  useEffect(() => layer.current?.set(point, radiusM, places), [places, point.lat, point.lng, radiusM]); // eslint-disable-line react-hooks/exhaustive-deps
  const fitted = useRef('');
  useEffect(() => {
    const key = `${radiusM}`;
    if (layer.current && fitted.current !== key) {
      fitted.current = key;
      layer.current.fit(point, radiusM);
    }
  }, [radiusM, map]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => layer.current?.focus(places.find((p) => p.id === picked) ?? null), [picked, places]);

  const toggle = (c: NearbyCategory) => setCategories((s) => (s.includes(c) ? s.filter((x) => x !== c) : [...s, c]));
  const directions = (p: NearbyPlaceDto) => `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${centre.lat}%2C${centre.lng}%3B${p.lat}%2C${p.lng}`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {NEARBY_CATEGORIES.map((c) => {
          const on = categories.includes(c);
          return (
            <button
              key={c}
              aria-pressed={on}
              onClick={() => toggle(c)}
              className={cn('inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs', on ? 'border-transparent bg-primary/12 font-medium text-primary' : 'text-muted-foreground')}
            >
              <span className="size-2 rounded-full" style={{ background: NEARBY_CATEGORY_COLORS[c] }} />
              {t(NEARBY_CATEGORY_LABELS[c])}
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-1.5 text-xs">
        <span className="text-muted-foreground">{t('Within')}</span>
        {NEARBY_RADII.map((r) => (
          <Button key={r} size="sm" variant={radiusM === r ? 'default' : 'outline'} className="h-7 px-2 text-xs" onClick={() => setRadiusM(r)}>
            {formatDistanceM(r)}
          </Button>
        ))}
      </div>
      {q.isError && <FormError message={errorMessage(q.error)} />}
      {!categories.length ? (
        <p className="text-sm text-muted-foreground">{t('Choose what to look for.')}</p>
      ) : q.isPending ? (
        <Skeleton className="h-40" />
      ) : !places.length ? (
        <p className="text-sm text-muted-foreground">{t('Nothing found within {{radius}}. Try a larger distance.', { radius: formatDistanceM(radiusM) })}</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {places.map((p) => {
            const d = describe(p);
            return (
              <li key={p.id} className={cn('flex items-start gap-2 px-2.5 py-2', picked === p.id && 'bg-muted/60')}>
                <span className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ background: NEARBY_CATEGORY_COLORS[p.category] }} />
                <button className="min-w-0 flex-1 text-left" onClick={() => setPicked(p.id)}>
                  <div className="truncate text-sm font-medium">{d.title}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {t(NEARBY_CATEGORY_LABELS[p.category])}
                    {p.name && ` · ${t(humanize(p.subclass))}`}
                  </div>
                </button>
                <div className="shrink-0 text-right">
                  <div className="text-xs font-medium tabular-nums">{formatDistanceM(p.distanceM)}</div>
                  <a className="inline-flex items-center gap-0.5 text-xs text-primary hover:underline" href={directions(p)} target="_blank" rel="noreferrer noopener">
                    {t('Route')}
                    <ExternalLinkIcon className="size-3" />
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-[11px] text-muted-foreground">{t('Straight-line distance. Places from OpenStreetMap; some may be missing or out of date.')}</p>
    </div>
  );
}

function NearbyVehicles({ object, centre, onPickObject }: { object: LiveObject; centre: { lat: number; lng: number }; onPickObject?: (objectId: string) => void }) {
  const { t } = useTranslation();
  const version = useLiveVersion(5000);
  const others = useMemo(
    () =>
      liveStore
        .all()
        .filter((o) => o.objectId !== object.objectId && o.lat !== null && o.lng !== null && !o.licenceLocked)
        .map((o) => ({ o, distanceM: haversineM(centre, { lat: o.lat!, lng: o.lng! }) }))
        .sort((a, b) => a.distanceM - b.distanceM)
        .slice(0, NEARBY_VEHICLES_MAX),
    [version, object.objectId, centre.lat, centre.lng], // eslint-disable-line react-hooks/exhaustive-deps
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
  const roadOf = new Map((road.data ?? []).map((r) => [r.objectId, r]));

  if (!others.length) return <p className="text-sm text-muted-foreground">{t('No other vehicles with a position on your map.')}</p>;
  return (
    <div className="space-y-2">
      <ul className="divide-y rounded-lg border">
        {others.map(({ o, distanceM }) => {
          const r = roadOf.get(o.objectId);
          return (
            <li key={o.objectId}>
              <button className="flex w-full items-start gap-2 px-2.5 py-2 text-left hover:bg-muted/50" onClick={() => onPickObject?.(o.objectId)}>
                <MapPinIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-medium">{o.name}</span>
                    {o.shared && (
                      <Badge variant="info">
                        <ShareIcon />
                        {t('Shared')}
                      </Badge>
                    )}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {o.plateNumber && o.plateNumber !== o.name ? `${o.plateNumber} · ` : ''}
                    {t(humanize(o.status ?? 'unknown'))}
                  </div>
                </div>
                <div className="shrink-0 text-right text-xs tabular-nums">
                  {r ? (
                    <>
                      <div className="font-medium">{formatDistanceM(r.distanceM)}</div>
                      <div className="text-muted-foreground">{t('{{time}} by road', { time: minutes(r.durationS) })}</div>
                    </>
                  ) : (
                    <>
                      <div className="font-medium">{formatDistanceM(distanceM)}</div>
                      <div className="text-muted-foreground">{t('straight line')}</div>
                    </>
                  )}
                </div>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="text-[11px] text-muted-foreground">
        {road.isPending && nearestIds.length ? t('Working out road distances…') : road.data && !road.data.length ? t('Road distances are not available right now; straight-line distances shown.') : t('Road distance and drive time for the nearest {{n}}; others in a straight line.', { n: NEARBY_ROAD_MAX })}
      </p>
    </div>
  );
}
