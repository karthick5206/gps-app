/**
 * Minimal Mapbox Vector Tile (MVT 2.1) reader for point features of one layer: enough to read the OpenMapTiles "poi"
 * layer of our own basemap tiles without a decoder dependency. Lines and polygons are skipped; for a multi-point the
 * first point is taken. Spec: https://github.com/mapbox/vector-tile-spec/tree/master/2.1
 */

export interface TilePoint {
  /** Feature index in the layer (stable for the same tile). */
  index: number;
  lat: number;
  lng: number;
  props: Record<string, string | number | boolean>;
}

class Reader {
  pos: number;
  constructor(
    readonly buf: Uint8Array,
    start = 0,
    readonly end = buf.length,
  ) {
    this.pos = start;
  }

  varint(): number {
    let result = 0;
    let shift = 0;
    for (;;) {
      if (this.pos >= this.end) throw new Error('MVT: truncated varint');
      const b = this.buf[this.pos++];
      // Above 2^53 precision is lost; MVT values used here (ids, counts, coordinates) stay far below.
      result += (b & 0x7f) * 2 ** shift;
      if (b < 0x80) return result;
      shift += 7;
      if (shift > 63) throw new Error('MVT: bad varint');
    }
  }

  /** Field number and wire type of the next key. */
  key(): { field: number; wire: number } {
    const k = this.varint();
    return { field: Math.floor(k / 8), wire: k & 7 };
  }

  bytes(): { start: number; end: number } {
    const len = this.varint();
    const start = this.pos;
    this.pos += len;
    if (this.pos > this.end) throw new Error('MVT: truncated field');
    return { start, end: this.pos };
  }

  string(): string {
    const { start, end } = this.bytes();
    return Buffer.from(this.buf.buffer, this.buf.byteOffset + start, end - start).toString('utf8');
  }

  skip(wire: number): void {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) this.bytes();
    else if (wire === 5) this.pos += 4;
    else throw new Error(`MVT: unsupported wire type ${wire}`);
  }

  packed(): number[] {
    const { start, end } = this.bytes();
    const r = new Reader(this.buf, start, end);
    const out: number[] = [];
    while (r.pos < end) out.push(r.varint());
    return out;
  }
}

const zigzag = (n: number) => (n % 2 === 0 ? n / 2 : -(n + 1) / 2);

function readValue(r: Reader, end: number): string | number | boolean | null {
  let v: string | number | boolean | null = null;
  const dv = new DataView(r.buf.buffer, r.buf.byteOffset);
  while (r.pos < end) {
    const { field, wire } = r.key();
    if (field === 1 && wire === 2) v = r.string();
    else if (field === 2 && wire === 5) {
      v = dv.getFloat32(r.pos, true);
      r.pos += 4;
    } else if (field === 3 && wire === 1) {
      v = dv.getFloat64(r.pos, true);
      r.pos += 8;
    } else if ((field === 4 || field === 5) && wire === 0) v = r.varint();
    else if (field === 6 && wire === 0) v = zigzag(r.varint());
    else if (field === 7 && wire === 0) v = r.varint() !== 0;
    else r.skip(wire);
  }
  return v;
}

/** Tile pixel (gx, gy) of tile z/x/y with `extent` → WGS84. */
function toLngLat(z: number, x: number, y: number, extent: number, gx: number, gy: number): { lat: number; lng: number } {
  const n = 2 ** z;
  const px = (x + gx / extent) / n;
  const py = (y + gy / extent) / n;
  return { lng: px * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * py))) * 180) / Math.PI };
}

/** Point features of `layerName` in tile z/x/y (`data` must already be un-gzipped). */
export function readTilePoints(data: Uint8Array, z: number, x: number, y: number, layerName: string): TilePoint[] {
  const tile = new Reader(data);
  while (tile.pos < tile.end) {
    const { field, wire } = tile.key();
    if (field !== 3 || wire !== 2) {
      tile.skip(wire);
      continue;
    }
    const { start, end } = tile.bytes();
    const out = readLayer(new Reader(data, start, end), end, layerName, z, x, y);
    if (out) return out;
  }
  return [];
}

function readLayer(r: Reader, end: number, layerName: string, z: number, x: number, y: number): TilePoint[] | null {
  // Fields may come in any order: collect first, then decode features.
  let name = '';
  let extent = 4096;
  const keys: string[] = [];
  const values: (string | number | boolean | null)[] = [];
  const features: { start: number; end: number }[] = [];
  while (r.pos < end) {
    const { field, wire } = r.key();
    if (field === 1 && wire === 2) {
      name = r.string();
      if (name !== layerName) return null;
    } else if (field === 2 && wire === 2) features.push(r.bytes());
    else if (field === 3 && wire === 2) keys.push(r.string());
    else if (field === 4 && wire === 2) {
      const b = r.bytes();
      values.push(readValue(new Reader(r.buf, b.start, b.end), b.end));
    } else if (field === 5 && wire === 0) extent = r.varint();
    else r.skip(wire);
  }
  if (name !== layerName) return null;
  const out: TilePoint[] = [];
  features.forEach((f, index) => {
    const fr = new Reader(r.buf, f.start, f.end);
    let type = 0;
    let tags: number[] = [];
    let geom: number[] = [];
    while (fr.pos < f.end) {
      const { field, wire } = fr.key();
      if (field === 2 && wire === 2) tags = fr.packed();
      else if (field === 3 && wire === 0) type = fr.varint();
      else if (field === 4 && wire === 2) geom = fr.packed();
      else fr.skip(wire);
    }
    // POINT = 1; first command must be MoveTo (1) with at least one point.
    if (type !== 1 || geom.length < 3 || (geom[0] & 7) !== 1 || geom[0] >> 3 < 1) return;
    const props: Record<string, string | number | boolean> = {};
    for (let i = 0; i + 1 < tags.length; i += 2) {
      const k = keys[tags[i]];
      const v = values[tags[i + 1]];
      if (k !== undefined && v !== null && v !== undefined) props[k] = v;
    }
    out.push({ index, props, ...toLngLat(z, x, y, extent, zigzag(geom[1]), zigzag(geom[2])) });
  });
  return out;
}

/** Tile column / row of a coordinate at zoom z. */
export function tileOf(lat: number, lng: number, z: number): { x: number; y: number } {
  const n = 2 ** z;
  const r = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  return {
    x: Math.min(n - 1, Math.max(0, Math.floor(((lng + 180) / 360) * n))),
    y: Math.min(n - 1, Math.max(0, Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n))),
  };
}
