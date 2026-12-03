import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import {
  haversineM,
  NEARBY_CATEGORIES,
  NEARBY_MAX_RADIUS_M,
  NEARBY_PER_CATEGORY,
  NEARBY_ROAD_MAX,
  nearbyCategoryOf,
  type NearbyCategory,
  type NearbyPlaceDto,
  type NearbyRoadDto,
} from '@veetracer/shared';
import { gunzipSync } from 'node:zlib';
import { AuthContext } from '../access/auth-context';
import { LiveService } from '../live/live.service';
import { RoutingService } from '../routing/routing.service';
import { readTilePoints, tileOf } from './mvt-points';

/** Zoom of the tiles read: OpenMapTiles carries every poi from z14. */
const Z = 14;
/** A 5 km radius needs at most ~6 × 6 tiles at z14 in India; more is refused (a bad coordinate). */
const MAX_TILES = 49;
const CACHE_MAX = 600;
const CACHE_MS = 6 * 3600_000;
const FETCH_TIMEOUT_MS = 8000;
const FETCH_PARALLEL = 6;
const ROAD_TIMEOUT_MS = 6000;

interface CachedPoi {
  id: string;
  name: string;
  category: NearbyCategory;
  subclass: string;
  lat: number;
  lng: number;
}

/**
 * Nearby places from our own basemap (env MAP_TILES_URL, a `{z}/{x}/{y}` template; on live the local Martin server)
 * and road distances from the self-hosted routing engine. Decoded tiles are kept in memory (they change only when the
 * map data is rebuilt).
 */
@Injectable()
export class NearbyService {
  private readonly logger = new Logger('Nearby');
  private readonly tilesUrl = process.env.MAP_TILES_URL?.trim() || 'https://app.veetrax.com/tiles/india/{z}/{x}/{y}';
  private readonly cache = new Map<string, { at: number; pois: CachedPoi[] }>();
  private readonly inFlight = new Map<string, Promise<CachedPoi[]>>();

  constructor(
    private readonly live: LiveService,
    private readonly routing: RoutingService,
  ) {}

  async places(lat: number, lng: number, radiusM: number, categories: NearbyCategory[]): Promise<NearbyPlaceDto[]> {
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 85 || Math.abs(lng) > 180) throw new BadRequestException('Invalid position');
    const radius = Math.round(radiusM);
    if (!Number.isFinite(radius) || radius < 100 || radius > NEARBY_MAX_RADIUS_M) throw new BadRequestException(`Radius: 100 to ${NEARBY_MAX_RADIUS_M} m`);
    const wanted = new Set(categories.filter((c) => (NEARBY_CATEGORIES as readonly string[]).includes(c)));
    if (!wanted.size) throw new BadRequestException('Choose at least one kind of place');

    const dLat = radius / 111_320;
    const dLng = radius / (111_320 * Math.max(0.01, Math.cos((lat * Math.PI) / 180)));
    const a = tileOf(lat + dLat, lng - dLng, Z);
    const b = tileOf(lat - dLat, lng + dLng, Z);
    const tiles: { x: number; y: number }[] = [];
    for (let x = a.x; x <= b.x; x++) for (let y = a.y; y <= b.y; y++) tiles.push({ x, y });
    if (tiles.length > MAX_TILES) throw new BadRequestException('Search area too large');

    const lists: CachedPoi[][] = [];
    for (let i = 0; i < tiles.length; i += FETCH_PARALLEL) {
      lists.push(...(await Promise.all(tiles.slice(i, i + FETCH_PARALLEL).map((t) => this.tilePois(t.x, t.y)))));
    }

    // Tiles carry a buffer: a place near a tile edge appears in both tiles. Keep one per name / kind / position.
    const seen = new Set<string>();
    const found: NearbyPlaceDto[] = [];
    for (const p of lists.flat()) {
      if (!wanted.has(p.category)) continue;
      const distanceM = Math.round(haversineM({ lat, lng }, p));
      if (distanceM > radius) continue;
      const key = `${p.name}|${p.subclass}|${p.lat.toFixed(4)}|${p.lng.toFixed(4)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ ...p, distanceM });
    }
    found.sort((x, y) => x.distanceM - y.distanceM);
    const perCategory = new Map<NearbyCategory, number>();
    return found.filter((p) => {
      const n = (perCategory.get(p.category) ?? 0) + 1;
      perCategory.set(p.category, n);
      return n <= NEARBY_PER_CATEGORY;
    });
  }

  /** Categorised pois of one z14 tile (memory cache, one fetch at a time per tile). */
  private tilePois(x: number, y: number): Promise<CachedPoi[]> {
    const key = `${x}/${y}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return Promise.resolve(hit.pois);
    const running = this.inFlight.get(key);
    if (running) return running;
    const p = this.fetchTile(x, y)
      .then((pois) => {
        if (this.cache.size >= CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
        this.cache.set(key, { at: Date.now(), pois });
        return pois;
      })
      .finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, p);
    return p;
  }

  private async fetchTile(x: number, y: number): Promise<CachedPoi[]> {
    const url = this.tilesUrl.replace('{z}', String(Z)).replace('{x}', String(x)).replace('{y}', String(y));
    let res: Response;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { 'Accept-Encoding': 'gzip' } });
    } catch (e) {
      this.logger.warn(`Map tile ${Z}/${x}/${y} failed: ${(e as Error).message}`);
      throw new BadRequestException('Map data is not reachable right now; try again');
    }
    // No tile (sea, outside the map): no places.
    if (res.status === 204 || res.status === 404) return [];
    if (!res.ok) {
      this.logger.warn(`Map tile ${Z}/${x}/${y}: HTTP ${res.status}`);
      throw new BadRequestException('Map data is not reachable right now; try again');
    }
    let data: Uint8Array = new Uint8Array(await res.arrayBuffer());
    if (data[0] === 0x1f && data[1] === 0x8b) data = gunzipSync(data);
    const out: CachedPoi[] = [];
    for (const p of readTilePoints(data, Z, x, y, 'poi')) {
      const cls = String(p.props.class ?? '');
      const subclass = String(p.props.subclass ?? cls);
      const category = nearbyCategoryOf(cls, subclass);
      if (!category) continue;
      const name = String(p.props['name:latin'] ?? p.props.name_en ?? p.props.name ?? '').trim();
      out.push({ id: `${x}.${y}.${p.index}`, name, category, subclass, lat: p.lat, lng: p.lng });
    }
    return out;
  }

  /**
   * Road distance and drive time from up to NEARBY_ROAD_MAX vehicles to a point. Only vehicles the caller sees on the
   * live map (own scope + shared) are used; their positions come from the server, never from the request.
   */
  async road(ctx: AuthContext, lat: number, lng: number, objectIds: string[]): Promise<NearbyRoadDto[]> {
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 85 || Math.abs(lng) > 180) throw new BadRequestException('Invalid position');
    const ids = [...new Set(objectIds)].slice(0, NEARBY_ROAD_MAX);
    if (!ids.length) return [];
    const visible = (await this.live.snapshot(ctx, true)).filter((o) => ids.includes(o.objectId) && o.lat !== null && o.lng !== null && !o.licenceLocked);
    const results = await Promise.all(
      visible.map(async (o): Promise<NearbyRoadDto | null> => {
        const timeout = new Promise<null>((r) => setTimeout(() => r(null), ROAD_TIMEOUT_MS));
        const road = await Promise.race([this.routing.route({ lat: o.lat!, lng: o.lng! }, { lat, lng }).catch(() => null), timeout]);
        return road ? { objectId: o.objectId, distanceM: Math.round(road.m), durationS: Math.round(road.s) } : null;
      }),
    );
    return results.filter((r): r is NearbyRoadDto => !!r);
  }
}
