import { gzipSync } from 'node:zlib';
import { haversineM, nearbyCategoryOf } from '@veetracer/shared';
import { readTilePoints, tileOf } from './mvt-points';
import { NearbyService } from './nearby.service';

// ── A tiny MVT encoder for tests (points only) ──
const varint = (n: number): number[] => {
  const out: number[] = [];
  while (n >= 0x80) {
    out.push((n % 0x80) | 0x80);
    n = Math.floor(n / 0x80);
  }
  out.push(n);
  return out;
};
const key = (field: number, wire: number) => varint(field * 8 + wire);
const lenField = (field: number, bytes: number[]) => [...key(field, 2), ...varint(bytes.length), ...bytes];
const str = (s: string) => [...Buffer.from(s, 'utf8')];
const zz = (n: number) => (n >= 0 ? n * 2 : -n * 2 - 1);

interface TestPoi {
  gx: number;
  gy: number;
  props: Record<string, string>;
}

function encodeTile(layers: { name: string; points: TestPoi[]; lines?: number }[], extent = 4096): Uint8Array {
  const out: number[] = [];
  for (const layer of layers) {
    const keys: string[] = [];
    const values: string[] = [];
    const idx = <T>(arr: T[], v: T) => (arr.includes(v) ? arr.indexOf(v) : arr.push(v) - 1);
    const feats: number[][] = layer.points.map((p) => {
      const tags = Object.entries(p.props).flatMap(([k, v]) => [idx(keys, k), idx(values, v)]);
      const geom = [9, zz(p.gx), zz(p.gy)]; // MoveTo, count 1
      return [...lenField(2, tags.flatMap(varint)), ...key(3, 0), ...varint(1), ...lenField(4, geom.flatMap(varint))];
    });
    // A line feature (type 2) must be skipped.
    for (let i = 0; i < (layer.lines ?? 0); i++) feats.push([...key(3, 0), ...varint(2), ...lenField(4, [9, 0, 0, 10, 2, 2].flatMap(varint))]);
    const body = [
      ...key(15, 0),
      ...varint(2),
      ...lenField(1, str(layer.name)),
      ...feats.flatMap((f) => lenField(2, f)),
      ...keys.flatMap((k) => lenField(3, str(k))),
      ...values.flatMap((v) => lenField(4, lenField(1, str(v)))),
      ...key(5, 0),
      ...varint(extent),
    ];
    out.push(...lenField(3, body));
  }
  return new Uint8Array(out);
}

describe('readTilePoints', () => {
  it('reads points of the named layer with properties and WGS84 positions; skips other layers and lines', () => {
    const tile = encodeTile([
      { name: 'water', points: [{ gx: 1, gy: 1, props: { class: 'lake' } }] },
      {
        name: 'poi',
        lines: 1,
        points: [
          { gx: 0, gy: 0, props: { class: 'fuel', subclass: 'fuel', name: 'IOCL' } },
          { gx: 2048, gy: 2048, props: { class: 'hospital', subclass: 'clinic', name: 'Clinic' } },
        ],
      },
    ]);
    const pts = readTilePoints(tile, 14, 11845, 7591, 'poi');
    expect(pts).toHaveLength(2);
    expect(pts[0].props).toEqual({ class: 'fuel', subclass: 'fuel', name: 'IOCL' });
    // Top-left corner of tile 14/11845/7591 and its centre.
    expect(tileOf(pts[0].lat - 1e-9, pts[0].lng + 1e-9, 14)).toEqual({ x: 11845, y: 7591 });
    expect(tileOf(pts[1].lat, pts[1].lng, 14)).toEqual({ x: 11845, y: 7591 });
    expect(pts[1].lng).toBeCloseTo((11845.5 / 16384) * 360 - 180, 9);
    expect(readTilePoints(tile, 14, 11845, 7591, 'transportation')).toEqual([]);
  });

  it('refuses a truncated tile instead of reading garbage', () => {
    const tile = encodeTile([{ name: 'poi', points: [{ gx: 5, gy: 5, props: { class: 'atm' } }] }]);
    expect(() => readTilePoints(tile.subarray(0, tile.length - 3), 14, 0, 0, 'poi')).toThrow(/MVT/);
  });
});

describe('nearbyCategoryOf', () => {
  it.each([
    ['fuel', 'fuel', 'FUEL'],
    ['fuel', 'charging_station', 'EV_CHARGING'],
    ['hospital', 'clinic', 'HOSPITAL'],
    ['fire_station', 'fire_station', 'POLICE'],
    ['car', 'car_repair', 'MECHANIC'],
    ['shop', 'motorcycle', 'MECHANIC'],
    ['car', 'car_wash', null],
    ['bank', 'bank', 'ATM'],
    ['lodging', 'guest_house', 'HOTEL'],
    ['motorcycle_parking', 'motorcycle_parking', 'PARKING'],
    ['shop', 'jewelry', null],
    ['place_of_worship', 'hindu', null],
  ])('%s/%s → %s', (cls, sub, want) => expect(nearbyCategoryOf(cls, sub)).toBe(want));
});

describe('NearbyService.places', () => {
  const centre = { lat: 13.0827, lng: 80.2707 };
  let calls: string[];
  const realFetch = global.fetch;

  // Every tile answers the same poi list placed relative to the search centre (so tile edges duplicate them).
  function serve(pois: { dLat: number; dLng: number; props: Record<string, string> }[], gzip = false) {
    calls = [];
    global.fetch = jest.fn(async (url: string) => {
      calls.push(url);
      const m = /\/14\/(\d+)\/(\d+)$/.exec(url)!;
      const x = Number(m[1]);
      const y = Number(m[2]);
      const n = 2 ** 14;
      const points = pois.map((p) => {
        const lat = centre.lat + p.dLat;
        const lng = centre.lng + p.dLng;
        const px = ((lng + 180) / 360) * n;
        const r = (lat * Math.PI) / 180;
        const py = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
        return { gx: Math.round((px - x) * 4096), gy: Math.round((py - y) * 4096), props: p.props };
      });
      const body = encodeTile([{ name: 'poi', points }]);
      return new Response(new Uint8Array(gzip ? gzipSync(body) : body) as unknown as BodyInit, { status: 200 });
    }) as unknown as typeof fetch;
  }
  afterEach(() => (global.fetch = realFetch));

  const svc = () => new NearbyService({ snapshot: async () => [] } as never, { route: async () => null } as never);

  it('keeps only chosen kinds inside the radius, nearest first, one per place across tiles', async () => {
    serve([
      { dLat: 0.003, dLng: 0, props: { class: 'fuel', subclass: 'fuel', name: 'Near fuel' } },
      { dLat: 0.012, dLng: 0, props: { class: 'fuel', subclass: 'fuel', name: 'Far fuel' } },
      { dLat: 0.05, dLng: 0, props: { class: 'fuel', subclass: 'fuel', name: 'Outside' } },
      { dLat: -0.001, dLng: 0.001, props: { class: 'police', subclass: 'police', name: 'Police' } },
      { dLat: 0.001, dLng: 0, props: { class: 'shop', subclass: 'jewelry', name: 'Jewels' } },
    ]);
    const out = await svc().places(centre.lat, centre.lng, 2000, ['FUEL', 'POLICE']);
    expect(out.map((p) => p.name)).toEqual(['Police', 'Near fuel', 'Far fuel']);
    expect(out[1].distanceM).toBe(Math.round(haversineM(centre, out[1])));
    expect(out[1].distanceM).toBeGreaterThan(300);
    expect(out[1].distanceM).toBeLessThan(360);
    expect(calls.length).toBeGreaterThanOrEqual(4); // 2 km around the centre crosses tile edges
  });

  it('reads gzipped tiles, caches them, and refuses bad input', async () => {
    serve([{ dLat: 0.001, dLng: 0, props: { class: 'atm', subclass: 'atm', name: '' } }], true);
    const s = svc();
    const first = await s.places(centre.lat, centre.lng, 1000, ['ATM']);
    expect(first).toHaveLength(1);
    expect(first[0].name).toBe('');
    const n = calls.length;
    await s.places(centre.lat, centre.lng, 1000, ['ATM']);
    expect(calls.length).toBe(n);
    await expect(s.places(centre.lat, centre.lng, 9000, ['ATM'])).rejects.toThrow(/Radius/);
    await expect(s.places(centre.lat, centre.lng, 1000, [])).rejects.toThrow(/at least one/);
    await expect(s.places(99, centre.lng, 1000, ['ATM'])).rejects.toThrow(/position/);
  });
});

describe('NearbyService.road', () => {
  it('routes only vehicles the caller sees (server positions), at most five, skipping locked ones', async () => {
    const live = {
      snapshot: jest.fn(async () => [
        { objectId: 'a', lat: 13.0, lng: 80.2, licenceLocked: false },
        { objectId: 'b', lat: 13.1, lng: 80.3, shared: true },
        { objectId: 'c', lat: null, lng: null },
        { objectId: 'locked', lat: 13.0, lng: 80.2, licenceLocked: true },
      ]),
    };
    const routed: unknown[] = [];
    const routing = { route: jest.fn(async (from: unknown) => (routed.push(from), { m: 1234.4, s: 300.6, shape: [] })) };
    const s = new NearbyService(live as never, routing as never);
    const out = await s.road({} as never, 13.05, 80.25, ['a', 'b', 'c', 'locked', 'someone-else']);
    expect(out).toEqual([
      { objectId: 'a', distanceM: 1234, durationS: 301 },
      { objectId: 'b', distanceM: 1234, durationS: 301 },
    ]);
    expect(routed).toEqual([{ lat: 13.0, lng: 80.2 }, { lat: 13.1, lng: 80.3 }]);
    expect(live.snapshot).toHaveBeenCalledWith({}, true);
  });
});
