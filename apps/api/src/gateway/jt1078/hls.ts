import type { AvcAccessUnit } from './flv';

/**
 * Live HLS for iPhones (AVPlayer cannot play HTTP-FLV): the same H.264 access units cut into short MPEG-TS segments,
 * kept in memory, with a sliding playlist. Video only (the cameras' G.711 / G.726 audio is not allowed in HLS).
 * No ffmpeg: a minimal TS muxer (PAT, PMT, one H.264 PES stream with PTS and PCR).
 */

const TS = 188;
const PID_PMT = 0x1000;
const PID_VIDEO = 0x100;
/** 90 kHz clock offset so the first PTS is not 0 (some players dislike it). */
const PTS_OFFSET = 90_000;
/** Cut a new segment at the first keyframe after this much video. */
export const HLS_SEGMENT_MS = 2_000;
/** Segments kept (and listed) for players that are a little behind. */
export const HLS_KEEP = 6;
/** Playlist entries shown: enough for AVPlayer to start (it wants about three target durations). */
const HLS_LIST = 4;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i << 24;
    for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
    t[i] = c >>> 0;
  }
  return t;
})();

/** CRC-32/MPEG-2 of a PSI section. */
export function crc32mpeg(b: Buffer): number {
  let crc = 0xffffffff;
  for (const x of b) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ x) & 0xff]) >>> 0;
  return crc >>> 0;
}

function psiPacket(pid: number, section: Buffer, cc: number): Buffer {
  const p = Buffer.alloc(TS, 0xff);
  p[0] = 0x47;
  p[1] = 0x40 | ((pid >> 8) & 0x1f);
  p[2] = pid & 0xff;
  p[3] = 0x10 | (cc & 0x0f);
  p[4] = 0; // pointer field
  section.copy(p, 5);
  return p;
}

function section(tableId: number, idExt: number, body: Buffer): Buffer {
  const len = 5 + body.length + 4; // after section_length: ext(2) ver(1) sec(1) last(1) + body + crc
  const s = Buffer.alloc(3 + len);
  s[0] = tableId;
  s.writeUInt16BE(0xb000 | len, 1);
  s.writeUInt16BE(idExt, 3);
  s[5] = 0xc1; // version 0, current
  s[6] = 0;
  s[7] = 0;
  body.copy(s, 8);
  s.writeUInt32BE(crc32mpeg(s.subarray(0, s.length - 4)), s.length - 4);
  return s;
}

const PAT = section(0x00, 1, Buffer.from([0x00, 0x01, 0xe0 | (PID_PMT >> 8), PID_PMT & 0xff]));
const PMT = section(0x02, 1, Buffer.from([0xe0 | (PID_VIDEO >> 8), PID_VIDEO & 0xff, 0xf0, 0x00, 0x1b, 0xe0 | (PID_VIDEO >> 8), PID_VIDEO & 0xff, 0xf0, 0x00]));

function ptsBytes(pts: number, marker: number): Buffer {
  const b = Buffer.alloc(5);
  const hi = Math.floor(pts / 2 ** 30) & 0x07;
  const mid = Math.floor(pts / 2 ** 15) & 0x7fff;
  const lo = pts & 0x7fff;
  b[0] = (marker << 4) | (hi << 1) | 1;
  b.writeUInt16BE((mid << 1) | 1, 1);
  b.writeUInt16BE((lo << 1) | 1, 3);
  return b;
}

const START = Buffer.from([0, 0, 0, 1]);
const AUD = Buffer.from([0, 0, 0, 1, 0x09, 0xf0]);

/** Annex-B payload of one access unit: AUD, SPS + PPS before a keyframe, then the NAL units. */
export function annexB(au: AvcAccessUnit, sps: Buffer | null, pps: Buffer | null): Buffer {
  const parts: Buffer[] = [AUD];
  if (au.keyframe && sps && pps) parts.push(START, sps, START, pps);
  for (const n of au.nals) parts.push(START, n);
  return Buffer.concat(parts);
}

/** One MPEG-TS muxer per segment run (continuity counters carry across segments). */
export class TsMuxer {
  private cc = { pat: 0, pmt: 0, video: 0 };

  tables(): Buffer {
    return Buffer.concat([psiPacket(0, PAT, this.cc.pat++), psiPacket(PID_PMT, PMT, this.cc.pmt++)]);
  }

  /** TS packets for one access unit at `ms` (stream-relative milliseconds). */
  video(payload: Buffer, ms: number, keyframe: boolean): Buffer {
    const pts = PTS_OFFSET + Math.round(ms * 90);
    const header = Buffer.concat([Buffer.from([0, 0, 1, 0xe0, 0, 0, 0x80, 0x80, 5]), ptsBytes(pts, 2)]);
    const pes = Buffer.concat([header, payload]);
    const out: Buffer[] = [];
    let o = 0;
    let first = true;
    while (o < pes.length) {
      const p = Buffer.alloc(TS, 0xff);
      p[0] = 0x47;
      p[1] = (first ? 0x40 : 0) | ((PID_VIDEO >> 8) & 0x1f);
      p[2] = PID_VIDEO & 0xff;
      let af: Buffer | null = null;
      if (first) {
        // PCR with every access unit start (PCR = PTS), random-access flag on keyframes.
        const pcr = pts;
        af = Buffer.alloc(8);
        af[0] = 7;
        af[1] = 0x10 | (keyframe ? 0x40 : 0);
        const base = pcr;
        af.writeUInt32BE(Math.floor(base / 2) >>> 0, 2);
        af[6] = ((base & 1) << 7) | 0x7e;
        af[7] = 0;
      }
      const room = TS - 4 - (af ? af.length : 0);
      const left = pes.length - o;
      if (left < room) {
        // Last packet: pad with adaptation-field stuffing.
        const stuff = room - left;
        if (af) {
          const grown = Buffer.alloc(af.length + stuff, 0xff);
          af.copy(grown);
          grown[0] = af[0] + stuff;
          af = grown;
        } else {
          af = Buffer.alloc(stuff, 0xff);
          af[0] = stuff - 1;
          if (stuff > 1) af[1] = 0x00;
        }
      }
      p[3] = (af ? 0x30 : 0x10) | (this.cc.video++ & 0x0f);
      let w = 4;
      if (af) {
        af.copy(p, 4);
        w += af.length;
      }
      const n = TS - w;
      pes.copy(p, w, o, o + n);
      o += n;
      out.push(p);
      first = false;
    }
    return Buffer.concat(out);
  }
}

interface Segment {
  seq: number;
  durationMs: number;
  data: Buffer;
}

/**
 * Sliding live HLS for one stream: segments start at keyframes, about `HLS_SEGMENT_MS` long, the last `HLS_KEEP`
 * kept in memory. Timestamps are re-based like the FLV viewers (devices reset or jitter their clock).
 */
export class HlsSegmenter {
  private readonly mux = new TsMuxer();
  private segments: Segment[] = [];
  private seq = 0;
  private current: { start: number; parts: Buffer[] } | null = null;
  private base: number | null = null;
  private last = 0;
  lastRequestAt = Date.now();

  push(au: AvcAccessUnit, sps: Buffer | null, pps: Buffer | null): void {
    if (!this.current && !au.keyframe) return; // wait for a keyframe to start
    const t = this.clock(au.timestamp);
    if (au.keyframe && this.current && t - this.current.start >= HLS_SEGMENT_MS) this.cut(t);
    if (!this.current) this.current = { start: t, parts: [this.mux.tables()] };
    this.current.parts.push(this.mux.video(annexB(au, sps, pps), t, au.keyframe));
  }

  private cut(t: number): void {
    const c = this.current!;
    this.segments.push({ seq: this.seq++, durationMs: Math.max(1, t - c.start), data: Buffer.concat(c.parts) });
    if (this.segments.length > HLS_KEEP) this.segments.shift();
    this.current = null;
  }

  private clock(timestamp: number): number {
    if (this.base === null) {
      this.base = timestamp;
      this.last = 0;
      return 0;
    }
    let t = timestamp - this.base;
    if (t < this.last || t - this.last > 10_000) {
      this.base = timestamp - this.last - 40;
      t = this.last + 40;
    }
    this.last = t;
    return t;
  }

  get ready(): boolean {
    return this.segments.length >= 2;
  }

  playlist(): string {
    const list = this.segments.slice(-HLS_LIST);
    const target = Math.max(1, ...list.map((s) => Math.ceil(s.durationMs / 1000)));
    const lines = ['#EXTM3U', '#EXT-X-VERSION:3', `#EXT-X-TARGETDURATION:${target}`, `#EXT-X-MEDIA-SEQUENCE:${list[0]?.seq ?? 0}`];
    for (const s of list) lines.push(`#EXTINF:${(s.durationMs / 1000).toFixed(3)},`, `${s.seq}.ts`);
    return lines.join('\n') + '\n';
  }

  segment(seq: number): Buffer | null {
    return this.segments.find((s) => s.seq === seq)?.data ?? null;
  }
}
