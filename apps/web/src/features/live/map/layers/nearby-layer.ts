import { NEARBY_CATEGORY_COLORS, type NearbyPlaceDto } from '@veetracer/shared';
import maplibregl, { type GeoJSONSource, type Map as MlMap, type MapLayerMouseEvent } from 'maplibre-gl';
import { circleRing } from '@/features/geofences/geometry';
import { LABEL_FONT } from '../map-style';
import { beneathMarkers, escapeHtml, keepAlive } from './addon';

const SRC = { places: 'nearby-places', area: 'nearby-area' } as const;
const IDS = { areaFill: 'nearby-area-fill', areaLine: 'nearby-area-line', dot: 'nearby-dot', focus: 'nearby-focus', label: 'nearby-label' } as const;
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

/**
 * Live map → vehicle → Nearby: the search circle and the places found (coloured by kind, names from zoom 14, the
 * picked place ringed). Created while the Nearby tab is open; `destroy()` removes everything.
 */
export class NearbyLayer {
  private places: GeoJSON.FeatureCollection = EMPTY;
  private area: GeoJSON.FeatureCollection = EMPTY;
  private focusId = '';
  private byId = new Map<string, NearbyPlaceDto>();
  private popup: maplibregl.Popup | null = null;
  private readonly dispose: () => void;

  constructor(
    private readonly map: MlMap,
    private readonly describe: (p: NearbyPlaceDto) => { title: string; detail: string },
    private readonly onPick: (p: NearbyPlaceDto) => void,
  ) {
    const stop = keepAlive(map, () => this.ensure());
    const click = (e: MapLayerMouseEvent) => {
      const id = e.features?.[0]?.properties?.id as string | undefined;
      const p = id ? this.byId.get(id) : undefined;
      if (p) this.onPick(p);
    };
    const enter = () => (map.getCanvas().style.cursor = 'pointer');
    const leave = () => (map.getCanvas().style.cursor = '');
    map.on('click', IDS.dot, click);
    map.on('mouseenter', IDS.dot, enter);
    map.on('mouseleave', IDS.dot, leave);
    this.dispose = () => {
      stop();
      map.off('click', IDS.dot, click);
      map.off('mouseenter', IDS.dot, enter);
      map.off('mouseleave', IDS.dot, leave);
    };
  }

  private ensure() {
    const m = this.map;
    if (!m.getSource(SRC.area)) m.addSource(SRC.area, { type: 'geojson', data: this.area });
    if (!m.getSource(SRC.places)) m.addSource(SRC.places, { type: 'geojson', data: this.places });
    const before = beneathMarkers(m);
    if (!m.getLayer(IDS.areaFill)) m.addLayer({ id: IDS.areaFill, type: 'fill', source: SRC.area, paint: { 'fill-color': '#2563eb', 'fill-opacity': 0.05 } }, before);
    if (!m.getLayer(IDS.areaLine)) m.addLayer({ id: IDS.areaLine, type: 'line', source: SRC.area, paint: { 'line-color': '#2563eb', 'line-width': 1.5, 'line-dasharray': [3, 2], 'line-opacity': 0.6 } }, before);
    if (!m.getLayer(IDS.focus))
      m.addLayer({ id: IDS.focus, type: 'circle', source: SRC.places, filter: ['==', ['get', 'id'], this.focusId], paint: { 'circle-radius': 13, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 3 } }, before);
    if (!m.getLayer(IDS.dot))
      m.addLayer({ id: IDS.dot, type: 'circle', source: SRC.places, paint: { 'circle-radius': 6.5, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } }, before);
    if (!m.getLayer(IDS.label))
      m.addLayer(
        {
          id: IDS.label,
          type: 'symbol',
          source: SRC.places,
          minzoom: 14,
          layout: { 'text-field': ['get', 'title'], 'text-font': LABEL_FONT, 'text-size': 11, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true },
          paint: { 'text-color': '#1f2937', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
        },
        before,
      );
  }

  /** Places found and the search circle around (lat, lng). */
  set(centre: { lat: number; lng: number }, radiusM: number, places: NearbyPlaceDto[]) {
    this.byId = new Map(places.map((p) => [p.id, p]));
    this.places = {
      type: 'FeatureCollection',
      features: places.map((p) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
        properties: { id: p.id, color: NEARBY_CATEGORY_COLORS[p.category], title: this.describe(p).title },
      })),
    };
    this.area = { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [circleRing(centre, radiusM)] }, properties: {} }] };
    (this.map.getSource(SRC.places) as GeoJSONSource | undefined)?.setData(this.places);
    (this.map.getSource(SRC.area) as GeoJSONSource | undefined)?.setData(this.area);
    if (this.focusId && !this.byId.has(this.focusId)) this.focus(null);
  }

  /** Rings a place, shows its name and centres the map on it (null clears). */
  focus(p: NearbyPlaceDto | null) {
    this.focusId = p?.id ?? '';
    if (this.map.getLayer(IDS.focus)) this.map.setFilter(IDS.focus, ['==', ['get', 'id'], this.focusId]);
    this.popup?.remove();
    this.popup = null;
    if (!p) return;
    const d = this.describe(p);
    this.popup = new maplibregl.Popup({ closeButton: false, maxWidth: '260px', offset: 14, className: 'vt-popup' })
      .setLngLat([p.lng, p.lat])
      .setHTML(`<div class="vt-popup-body"><div class="vt-popup-title"><span class="vt-dot" style="background:${NEARBY_CATEGORY_COLORS[p.category]}"></span>${escapeHtml(d.title)}</div><div class="vt-popup-meta">${escapeHtml(d.detail)}</div></div>`)
      .addTo(this.map);
    this.map.easeTo({ center: [p.lng, p.lat], zoom: Math.max(this.map.getZoom(), 15) });
  }

  /** Shows the whole search circle. */
  fit(centre: { lat: number; lng: number }, radiusM: number) {
    const dLat = radiusM / 111_320;
    const dLng = radiusM / (111_320 * Math.cos((centre.lat * Math.PI) / 180));
    this.map.fitBounds(
      [
        [centre.lng - dLng, centre.lat - dLat],
        [centre.lng + dLng, centre.lat + dLat],
      ],
      { padding: 40, maxZoom: 16 },
    );
  }

  destroy() {
    this.dispose();
    this.popup?.remove();
    for (const id of [IDS.label, IDS.dot, IDS.focus, IDS.areaLine, IDS.areaFill]) if (this.map.getLayer(id)) this.map.removeLayer(id);
    for (const id of [SRC.places, SRC.area]) if (this.map.getSource(id)) this.map.removeSource(id);
  }
}
