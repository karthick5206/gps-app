import 'maplibre-gl/dist/maplibre-gl.css';
import { MOVEMENT_STATUSES, type BranchDto, type LiveObject, type MovementStatus, type VehicleGroupDto } from '@veetracer/shared';
import { ListIcon, MapIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { MapPlaceSearch } from '@/components/map-place-search';
import { MapTools, vehicleCaption } from '@/components/map-tools';
import { storage } from '@/lib/storage';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/features/auth/auth-context';
import { named, useEntityOptions } from '@/features/masters/use-options';
import { themeStore } from '@/features/theme/theme-store';
import { prefersReducedMotion, useReducedMotion } from '@/hooks/use-reduced-motion';
import { errorMessage } from '@/lib/api';
import { i18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { EMPTY_FILTERS, baseMatcher, fullMatcher, parseStatusParam, type LiveFilters } from './filters';
import { liveStore } from './live-store';
import { attentionItems } from './attention';
import { LivePanel } from './LivePanel';
import { MapController } from './map/map-controller';
import { LiveMapOverlays } from './map/layers/LiveMapOverlays';
import { NeedsAttention } from './NeedsAttention';
import { ObjectDrawer } from './ObjectDrawer';
import { useLiveVersion, useNow } from './use-live';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function useMapController(containerRef: RefObject<HTMLDivElement | null>, onSelect: (id: string) => void, onFollowInterrupted: () => void) {
  const [controller, setController] = useState<MapController | null>(null);
  const [unsupported, setUnsupported] = useState(false);
  const callbacks = useRef({ onSelect, onFollowInterrupted });
  callbacks.current = { onSelect, onFollowInterrupted };
  const reducedMotion = useReducedMotion();

  // Created exactly once per mount; React state changes are pushed in through methods below.
  useEffect(() => {
    if (!containerRef.current) return;
    let c: MapController;
    try {
      c = new MapController({
        container: containerRef.current,
        theme: themeStore.getResolved(),
        reducedMotion: prefersReducedMotion(),
        onSelect: (id) => callbacks.current.onSelect(id),
        onFollowInterrupted: () => callbacks.current.onFollowInterrupted(),
      });
    } catch {
      // MapLibre throws when WebGL is unavailable (disabled GPU, old browser); keep the list usable.
      setUnsupported(true);
      return;
    }
    const unsubscribeTheme = themeStore.subscribe(() => c.setTheme(themeStore.getResolved()));
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(containerRef.current);
    setController(c);
    return () => {
      ro.disconnect();
      unsubscribeTheme();
      c.destroy();
      setController(null);
    };
  }, [containerRef]);

  useEffect(() => controller?.setReducedMotion(reducedMotion), [controller, reducedMotion]);
  // Marker labels (registration / person name) on or off; remembered in this browser.
  const [labels, setLabelsState] = useState(() => storage.get('vt.live.labels') !== '0');
  useEffect(() => controller?.setLabels(labels), [controller, labels]);
  const toggleLabels = () =>
    setLabelsState((v) => {
      storage.set('vt.live.labels', v ? '0' : '1');
      return !v;
    });
  return { controller, unsupported, labels, toggleLabels };
}

export function LiveMapPage() {
  const { t } = useTranslation();
  const { can, me } = useAuth();
  const [params] = useSearchParams();
  const containerRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [filters, setFilters] = useState<LiveFilters>(() => ({ ...EMPTY_FILTERS, statuses: parseStatusParam(params.get('status')) }));
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  // ?objectId= (e.g. from Ask VeeTrax) opens with that vehicle selected.
  const [activeId, setActiveId] = useState<string | null>(() => params.get('objectId'));
  const [following, setFollowing] = useState(() => !!params.get('objectId'));
  const [mobileView, setMobileView] = useState<'map' | 'list'>('map');
  const [loading, setLoading] = useState(!liveStore.snapshotLoaded);

  const version = useLiveVersion(1000);
  const tick = useNow(15_000); // periodic re-render so relative times advance without live updates
  const now = Date.now();

  const pick = useCallback((id: string) => {
    setActiveId(id);
    setFollowing(false);
    setMobileView('map');
  }, []);
  const { controller, unsupported, labels, toggleLabels } = useMapController(containerRef, pick, () => setFollowing(false));

  useEffect(() => {
    liveStore
      .loadSnapshot()
      .catch((err) => toast.error(i18n.t('Could not load live data: {{error}}', { error: errorMessage(err) })))
      .finally(() => setLoading(false));
  }, []);

  const branches = useEntityOptions<BranchDto>('/branches', named, { enabled: can('branches') });
  const groups = useEntityOptions<VehicleGroupDto>('/vehicle-groups', named, { enabled: can('vehicle_groups') });
  const groupMembers = useMemo(() => new Map(groups.rows.map((g) => [g.id, new Set(g.objects.map((o) => o.id))])), [groups.rows]);

  // Map filter updates immediately (not throttled with the list). The vehicle whose card is open always stays
  // on the map, even when the search / status / selected-only filters would hide it.
  useEffect(() => {
    const match = fullMatcher(filters, { groupMembers, selected });
    controller?.setPredicate(activeId ? (o) => o.objectId === activeId || match(o) : match);
  }, [controller, filters, groupMembers, selected, activeId]);

  // Opened from a link (alert "View", Ask VeeTrax): clear any filters that would hide the vehicle, so it shows
  // in the list and on the map, then select it.
  const filtersRef = useRef({ filters, groupMembers, selected });
  filtersRef.current = { filters, groupMembers, selected };
  const focusFromLink = useCallback(
    (id: string) => {
      const o = liveStore.get(id);
      const cur = filtersRef.current;
      if (o && !fullMatcher(cur.filters, { groupMembers: cur.groupMembers, selected: cur.selected })(o)) {
        setFilters(EMPTY_FILTERS);
        setSelected(new Set());
      }
      pick(id);
    },
    [pick],
  );
  // ?objectId= changing while the map is already open (Ask VeeTrax answer clicked on this page): select it too.
  const objectIdParam = params.get('objectId');
  const firstObjectParam = useRef(objectIdParam);
  useEffect(() => {
    if (!objectIdParam || objectIdParam === firstObjectParam.current) return;
    firstObjectParam.current = objectIdParam;
    focusFromLink(objectIdParam);
    controller?.zoomTo(objectIdParam);
  }, [objectIdParam, focusFromLink, controller]);
  useEffect(() => controller?.setSelected(activeId), [controller, activeId]);
  useEffect(() => controller?.follow(following ? activeId : null), [controller, following, activeId]);

  const { items, counts, attention } = useMemo(() => {
    void version; // recompute when the (throttled) live version changes
    const base = baseMatcher(filters, { groupMembers, selected });
    const statusSet = filters.statuses.length ? new Set<MovementStatus>(filters.statuses) : null;
    const c = Object.fromEntries(MOVEMENT_STATUSES.map((s) => [s, 0])) as Record<MovementStatus, number>;
    let total = 0;
    const list: LiveObject[] = [];
    const inScope: LiveObject[] = [];
    for (const o of liveStore.all()) {
      if (!base(o)) continue;
      c[o.status]++;
      inScope.push(o);
      total++;
      if (!statusSet || statusSet.has(o.status)) list.push(o);
    }
    list.sort((a, b) => collator.compare(a.name, b.name));
    // Needs attention follows the branch / group / type / search filters, not the status cards.
    return { items: list, counts: { ...c, total }, attention: attentionItems(inScope, tick) };
  }, [version, filters, groupMembers, selected, tick]);

  const active = activeId ? liveStore.get(activeId) : undefined;

  const toggleSelected = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const patchFilters = useCallback((patch: Partial<LiveFilters>) => setFilters((f) => ({ ...f, ...patch })), []);

  return (
    <div ref={pageRef} className="relative h-full min-h-[420px] overflow-hidden bg-background">
      {/* MapLibre forces `position: relative` on its container, so size it with h-full rather than inset. */}
      <div ref={containerRef} className="h-full w-full" role="region" aria-label={t('Live map')} />
      {unsupported && (
        <div className="absolute inset-0 flex items-center justify-center bg-muted p-6 text-center md:pl-[23rem]">
          <p className="max-w-sm text-sm text-muted-foreground">
            {t(
              "The map can't be shown because WebGL is turned off or not supported in this browser. Enable hardware acceleration or use a recent version of Chrome, Edge, Firefox or Safari. The vehicle list still works.",
            )}
          </p>
        </div>
      )}

      <LivePanel
        className={cn(
          'absolute inset-x-2 top-14 bottom-2 z-10 md:inset-auto md:top-3 md:bottom-3 md:left-3 md:flex md:w-[22rem]',
          mobileView === 'list' ? 'flex' : 'hidden',
        )}
        loading={loading}
        items={items}
        counts={counts}
        filters={filters}
        onFiltersChange={patchFilters}
        selected={selected}
        onToggleSelected={toggleSelected}
        onClearSelected={() => {
          setSelected(new Set());
          patchFilters({ selectedOnly: false });
        }}
        activeId={activeId}
        onPick={pick}
        branchOptions={can('branches') ? branches.options : null}
        groupOptions={can('vehicle_groups') ? groups.options : null}
        now={now}
      />

      {active && (
        <ObjectDrawer
          key={active.objectId}
          className="absolute inset-x-2 bottom-2 z-20 max-h-[60%] md:inset-x-auto md:top-3 md:right-3 md:bottom-3 md:max-h-none md:w-[22rem]"
          object={active}
          now={now}
          following={following}
          onFollowChange={setFollowing}
          onZoomTo={() => controller?.zoomTo(active.objectId)}
          map={controller?.mapInstance ?? null}
          onPickObject={(id) => {
            pick(id);
            controller?.zoomTo(id);
          }}
          onClose={() => {
            setActiveId(null);
            setFollowing(false);
          }}
        />
      )}

      {!unsupported && (
        // Phones: under the list / map switch while the map shows; tablets: hidden (the list panel takes the left);
        // desktop: next to the list panel.
        <MapPlaceSearch
          map={controller?.mapInstance ?? null}
          className={cn('absolute top-14 right-14 left-2 z-10 md:hidden lg:top-3 lg:right-auto lg:left-[24rem] lg:block lg:w-64', mobileView === 'list' && 'hidden')}
        />
      )}

      {!active && !loading && <NeedsAttention items={attention} onPick={pick} className="absolute right-14 bottom-8 z-10 hidden md:flex" />}

      {!unsupported && (
        // Phones: while the list covers the map, the map buttons hide (they sat over the list's collapse button).
        <div className={cn('absolute top-3 right-3 z-10 flex-col items-end gap-2', mobileView === 'list' ? 'hidden md:flex' : 'flex')}>
          <LiveMapOverlays controller={controller} onFocusObject={focusFromLink} />
          <MapTools snapshot={controller ? () => controller.snapshot() : null} fileName={() => `live-map-${new Date().toISOString().slice(0, 16).replace(':', '-')}.png`}
            fullscreen={pageRef}
            labels={{ on: labels, onToggle: toggleLabels }}
            caption={() => {
              const o = activeId ? liveStore.get(activeId) : undefined;
              return { title: me?.company.name ?? '', lines: [t('Live map'), o && vehicleCaption(t, o, o.name), o && t('Speed {{speed}} km/h', { speed: Math.round(o.speedKph) })] };
            }}
          />
        </div>
      )}

      <Button
        variant="outline"
        className="absolute top-3 left-1/2 z-30 -translate-x-1/2 shadow-md md:hidden"
        onClick={() => setMobileView((v) => (v === 'map' ? 'list' : 'map'))}
      >
        {mobileView === 'map' ? <ListIcon /> : <MapIcon />}
        {mobileView === 'map' ? t('List ({{count}})', { count: items.length }) : t('Map')}
      </Button>
    </div>
  );
}
