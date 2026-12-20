/**
 * Dashcam audio for cab listen-in and two-way talk (JT/T 1078 0x9101 data type 2 / 3).
 *
 * Everything here works on 8 kHz mono PCM16 little-endian (`Buffer` of int16 LE), the rate every JT/T 1078 terminal
 * uses for talk. Codecs (1078 table 12 payload types): 6 G.711A, 7 G.711U, 8 G.726 (32 kbit/s), 26 IMA ADPCM.
 * Many terminals (HiSilicon chips) put a 4-byte header `00 01 <len/2> 00` in front of every audio frame; it is stripped
 * on the way in and added on the way out when the terminal used it.
 */

export const AudioPayload = { G711A: 6, G711U: 7, G726: 8, ADPCM: 26 } as const;
export const AUDIO_RATE = 8000;
/** Samples per packet sent to the terminal (40 ms). */
export const TALK_FRAME_SAMPLES = 320;

/** Log name of a 1078 audio payload type. */
export function audioName(pt: number): string {
  return pt === AudioPayload.G711A ? 'G.711A' : pt === AudioPayload.G711U ? 'G.711U' : pt === AudioPayload.G726 ? 'G.726' : pt === AudioPayload.ADPCM ? 'ADPCM' : `payload type ${pt}`;
}

export function isSupportedAudio(pt: number): boolean {
  return pt === AudioPayload.G711A || pt === AudioPayload.G711U || pt === AudioPayload.G726 || pt === AudioPayload.ADPCM;
}

const s16 = (x: number) => (x << 16) >> 16;

// ---- HiSilicon frame header ----

/** True when the frame starts with the HiSilicon `00 01 <len/2> 00` header (len/2 counts 16-bit words after it). */
export function hasHisiHeader(b: Buffer): boolean {
  return b.length >= 4 && b[0] === 0x00 && b[1] === 0x01 && b[3] === 0x00 && b[2] * 2 === b.length - 4;
}

export function stripHisi(b: Buffer): Buffer {
  return hasHisiHeader(b) ? b.subarray(4) : b;
}

export function addHisi(b: Buffer): Buffer {
  return Buffer.concat([Buffer.from([0x00, 0x01, (b.length >> 1) & 0xff, 0x00]), b]);
}

// ---- G.711 ----

export function alawToLinear(a: number): number {
  a ^= 0x55;
  let t = (a & 0x0f) << 4;
  const seg = (a & 0x70) >> 4;
  if (seg === 0) t += 8;
  else if (seg === 1) t += 0x108;
  else t = (t + 0x108) << (seg - 1);
  return a & 0x80 ? t : -t;
}

export function ulawToLinear(u: number): number {
  u = ~u & 0xff;
  let t = ((u & 0x0f) << 3) + 0x84;
  t <<= (u & 0x70) >> 4;
  return u & 0x80 ? 0x84 - t : t - 0x84;
}

const SEG_END = [0xff, 0x1ff, 0x3ff, 0x7ff, 0xfff, 0x1fff, 0x3fff, 0x7fff];

export function linearToAlaw(pcm: number): number {
  let mask: number;
  pcm >>= 3;
  if (pcm >= 0) mask = 0xd5;
  else {
    mask = 0x55;
    pcm = -pcm - 1;
  }
  let seg = 0;
  while (seg < 8 && pcm > SEG_END[seg] >> 3) seg++;
  if (seg >= 8) return 0x7f ^ mask;
  let aval = seg << 4;
  aval |= seg < 2 ? (pcm >> 1) & 0x0f : (pcm >> seg) & 0x0f;
  return aval ^ mask;
}

// ---- IMA ADPCM ----

const IMA_INDEX = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8];
const IMA_STEP = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209,
  230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749,
  3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623,
  27086, 29794, 32767,
];

const clamp16 = (v: number) => (v > 32767 ? 32767 : v < -32768 ? -32768 : v);
const clampIndex = (i: number) => (i < 0 ? 0 : i > 88 ? 88 : i);

export interface ImaState {
  predictor: number;
  index: number;
}

function imaDecodeNibble(s: ImaState, nibble: number): number {
  const step = IMA_STEP[s.index];
  let diff = step >> 3;
  if (nibble & 4) diff += step;
  if (nibble & 2) diff += step >> 1;
  if (nibble & 1) diff += step >> 2;
  s.predictor = clamp16(nibble & 8 ? s.predictor - diff : s.predictor + diff);
  s.index = clampIndex(s.index + IMA_INDEX[nibble]);
  return s.predictor;
}

function imaEncodeSample(s: ImaState, sample: number): number {
  const step = IMA_STEP[s.index];
  let diff = sample - s.predictor;
  let nibble = 0;
  if (diff < 0) {
    nibble = 8;
    diff = -diff;
  }
  let tmp = step;
  if (diff >= tmp) {
    nibble |= 4;
    diff -= tmp;
  }
  tmp >>= 1;
  if (diff >= tmp) {
    nibble |= 2;
    diff -= tmp;
  }
  tmp >>= 1;
  if (diff >= tmp) nibble |= 1;
  imaDecodeNibble(s, nibble);
  return nibble;
}

/**
 * JT/T 1078 ADPCM frame (HiSilicon layout, header already stripped): predictor int16 LE, step index, reserved, then
 * 4-bit samples, low nibble first.
 */
function adpcmDecode(b: Buffer): Buffer {
  if (b.length < 4) return Buffer.alloc(0);
  const s: ImaState = { predictor: b.readInt16LE(0), index: clampIndex(b[2]) };
  const out = Buffer.alloc((b.length - 4) * 4);
  let o = 0;
  for (let i = 4; i < b.length; i++) {
    out.writeInt16LE(imaDecodeNibble(s, b[i] & 0x0f), o);
    out.writeInt16LE(imaDecodeNibble(s, b[i] >> 4), o + 2);
    o += 4;
  }
  return out;
}

function adpcmEncode(pcm: Buffer, s: ImaState): Buffer {
  const n = pcm.length >> 1;
  const out = Buffer.alloc(4 + Math.ceil(n / 2));
  out.writeInt16LE(s.predictor, 0);
  out[2] = s.index;
  out[3] = 0;
  for (let i = 0; i < n; i += 2) {
    const lo = imaEncodeSample(s, pcm.readInt16LE(i * 2));
    const hi = i + 1 < n ? imaEncodeSample(s, pcm.readInt16LE(i * 2 + 2)) : 0;
    out[4 + (i >> 1)] = lo | (hi << 4);
  }
  return out;
}

// ---- G.726 32 kbit/s (ITU-T G.721 / G.726 reference algorithm, Sun Microsystems public-domain implementation) ----

const POWER2 = [1, 2, 4, 8, 0x10, 0x20, 0x40, 0x80, 0x100, 0x200, 0x400, 0x800, 0x1000, 0x2000, 0x4000];
const QTAB_721 = [-124, 80, 178, 246, 300, 349, 400];
const DQLNTAB = [-2048, 4, 135, 213, 273, 323, 373, 425, 425, 373, 323, 273, 213, 135, 4, -2048];
const WITAB = [-12, 18, 41, 64, 112, 198, 355, 1122, 1122, 355, 198, 112, 64, 41, 18, -12];
const FITAB = [0, 0, 0, 0x200, 0x200, 0x200, 0x600, 0xe00, 0xe00, 0x600, 0x200, 0x200, 0x200, 0, 0, 0];

export class G726State {
  yl = 34816;
  yu = 544;
  dms = 0;
  dml = 0;
  ap = 0;
  a = [0, 0];
  b = [0, 0, 0, 0, 0, 0];
  pk = [0, 0];
  dq = [32, 32, 32, 32, 32, 32];
  sr = [32, 32];
  td = 0;
}

function quan(val: number, table: number[], size: number): number {
  let i = 0;
  while (i < size && val >= table[i]) i++;
  return i;
}

function fmult(an: number, srn: number): number {
  const anmag = an > 0 ? an : -an & 0x1fff;
  const anexp = quan(anmag, POWER2, 15) - 6;
  const anmant = anmag === 0 ? 32 : anexp >= 0 ? anmag >> anexp : anmag << -anexp;
  const wanexp = anexp + ((srn >> 6) & 0xf) - 13;
  const wanmant = (anmant * (srn & 0o77) + 0x30) >> 4;
  const retval = wanexp >= 0 ? (wanmant << wanexp) & 0x7fff : wanmant >> -wanexp;
  return (an ^ srn) < 0 ? -retval : retval;
}

function predictorZero(s: G726State): number {
  let sezi = fmult(s.b[0] >> 2, s.dq[0]);
  for (let i = 1; i < 6; i++) sezi += fmult(s.b[i] >> 2, s.dq[i]);
  return sezi;
}

const predictorPole = (s: G726State) => fmult(s.a[1] >> 2, s.sr[1]) + fmult(s.a[0] >> 2, s.sr[0]);

function stepSize(s: G726State): number {
  if (s.ap >= 256) return s.yu;
  let y = s.yl >> 6;
  const dif = s.yu - y;
  const al = s.ap >> 2;
  if (dif > 0) y += (dif * al) >> 6;
  else if (dif < 0) y += (dif * al + 0x3f) >> 6;
  return y;
}

function quantize(d: number, y: number): number {
  const dqm = Math.abs(d);
  const exp = quan(dqm >> 1, POWER2, 15);
  const mant = ((dqm << 7) >> exp) & 0x7f;
  const dl = (exp << 7) + mant;
  const dln = dl - (y >> 2);
  const i = quan(dln, QTAB_721, 7);
  if (d < 0) return 15 - i;
  if (i === 0) return 15;
  return i;
}

function reconstruct(sign: number, dqln: number, y: number): number {
  const dql = dqln + (y >> 2);
  if (dql < 0) return sign ? -0x8000 : 0;
  const dex = (dql >> 7) & 15;
  const dqt = 128 + (dql & 127);
  const dq = (dqt << 7) >> (14 - dex);
  return sign ? dq - 0x8000 : dq;
}

function logOf(mag: number, negative: boolean): number {
  const exp = quan(mag, POWER2, 15);
  return s16((exp << 6) + ((mag << 6) >> exp) - (negative ? 0x400 : 0));
}

function update(s: G726State, y: number, wi: number, fi: number, dq: number, sr: number, dqsez: number): void {
  const pk0 = dqsez < 0 ? 1 : 0;
  let mag = dq & 0x7fff;
  const ylint = s.yl >> 15;
  const ylfrac = (s.yl >> 10) & 0x1f;
  const thr1 = (32 + ylfrac) << ylint;
  const thr2 = ylint > 9 ? 31 << 10 : thr1;
  const dqthr = (thr2 + (thr2 >> 1)) >> 1;
  const tr = s.td === 0 ? 0 : mag <= dqthr ? 0 : 1;

  s.yu = y + ((wi - y) >> 5);
  if (s.yu < 544) s.yu = 544;
  else if (s.yu > 5120) s.yu = 5120;
  s.yl += s.yu + (-s.yl >> 6);

  let a2p = 0;
  if (tr === 1) {
    s.a[0] = s.a[1] = 0;
    s.b.fill(0);
  } else {
    const pks1 = pk0 ^ s.pk[0];
    a2p = s16(s.a[1] - (s.a[1] >> 7));
    if (dqsez !== 0) {
      const fa1 = pks1 ? s.a[0] : -s.a[0];
      if (fa1 < -8191) a2p -= 0x100;
      else if (fa1 > 8191) a2p += 0xff;
      else a2p += fa1 >> 5;
      if (pk0 ^ s.pk[1]) {
        if (a2p <= -12160) a2p = -12288;
        else if (a2p >= 12416) a2p = 12288;
        else a2p -= 0x80;
      } else if (a2p <= -12416) a2p = -12288;
      else if (a2p >= 12160) a2p = 12288;
      else a2p += 0x80;
    }
    s.a[1] = s16(a2p);
    s.a[0] = s16(s.a[0] - (s.a[0] >> 8));
    if (dqsez !== 0) s.a[0] = s16(pks1 === 0 ? s.a[0] + 192 : s.a[0] - 192);
    const a1ul = 15360 - a2p;
    if (s.a[0] < -a1ul) s.a[0] = -a1ul;
    else if (s.a[0] > a1ul) s.a[0] = a1ul;
    for (let c = 0; c < 6; c++) {
      s.b[c] = s16(s.b[c] - (s.b[c] >> 8));
      if (dq & 0x7fff) s.b[c] = s16((dq ^ s.dq[c]) >= 0 ? s.b[c] + 128 : s.b[c] - 128);
    }
  }

  for (let c = 5; c > 0; c--) s.dq[c] = s.dq[c - 1];
  s.dq[0] = mag === 0 ? (dq >= 0 ? 0x20 : s16(0xfc20)) : logOf(mag, dq < 0);

  s.sr[1] = s.sr[0];
  if (sr === 0) s.sr[0] = 0x20;
  else if (sr > 0) s.sr[0] = logOf(sr, false);
  else if (sr > -32768) {
    mag = -sr;
    s.sr[0] = logOf(mag, true);
  } else s.sr[0] = s16(0xfc20);

  s.pk[1] = s.pk[0];
  s.pk[0] = pk0;

  if (tr === 1) s.td = 0;
  else if (a2p < -11776) s.td = 1;
  else s.td = 0;

  s.dms = s16(s.dms + ((fi - s.dms) >> 5));
  s.dml = s16(s.dml + (((fi << 2) - s.dml) >> 7));

  if (tr === 1) s.ap = 256;
  else if (y < 1536) s.ap += (0x200 - s.ap) >> 4;
  else if (s.td === 1) s.ap += (0x200 - s.ap) >> 4;
  else if (Math.abs((s.dms << 2) - s.dml) >= s.dml >> 3) s.ap += (0x200 - s.ap) >> 4;
  else s.ap += -s.ap >> 4;
  s.ap = s16(s.ap);
}

export function g726Decode4(s: G726State, code: number): number {
  const i = code & 0x0f;
  const sezi = predictorZero(s);
  const sez = sezi >> 1;
  const se = (sezi + predictorPole(s)) >> 1;
  const y = stepSize(s);
  const dq = reconstruct(i & 0x08, DQLNTAB[i], y);
  const sr = dq < 0 ? se - (dq & 0x3fff) : se + dq;
  const dqsez = sr - se + sez;
  update(s, y, WITAB[i] << 5, FITAB[i], dq, sr, dqsez);
  return clamp16(sr << 2);
}

export function g726Encode4(s: G726State, sample: number): number {
  const sl = sample >> 2;
  const sezi = predictorZero(s);
  const sez = sezi >> 1;
  const se = (sezi + predictorPole(s)) >> 1;
  const d = sl - se;
  const y = stepSize(s);
  const i = quantize(d, y);
  const dq = reconstruct(i & 8, DQLNTAB[i], y);
  const sr = dq < 0 ? se - (dq & 0x3fff) : se + dq;
  const dqsez = sr + sez - se;
  update(s, y, WITAB[i] << 5, FITAB[i], dq, sr, dqsez);
  return i;
}

// ---- Stream codecs (stateful per direction) ----

/** Decodes one terminal's audio frames to PCM16 LE; keeps codec state between frames. */
export class AudioDecoder {
  private readonly g726 = new G726State();
  /** True once a frame carried the HiSilicon header (the encoder for the same terminal mirrors it). */
  hisi = false;

  decode(payloadType: number, frame: Buffer): Buffer | null {
    if (hasHisiHeader(frame)) this.hisi = true;
    const b = stripHisi(frame);
    switch (payloadType) {
      case AudioPayload.G711A:
      case AudioPayload.G711U: {
        const out = Buffer.alloc(b.length * 2);
        const f = payloadType === AudioPayload.G711A ? alawToLinear : ulawToLinear;
        for (let i = 0; i < b.length; i++) out.writeInt16LE(f(b[i]), i * 2);
        return out;
      }
      case AudioPayload.G726: {
        // RFC 3551 packing: first sample in the low nibble.
        const out = Buffer.alloc(b.length * 4);
        for (let i = 0; i < b.length; i++) {
          out.writeInt16LE(g726Decode4(this.g726, b[i] & 0x0f), i * 4);
          out.writeInt16LE(g726Decode4(this.g726, b[i] >> 4), i * 4 + 2);
        }
        return out;
      }
      case AudioPayload.ADPCM:
        return adpcmDecode(b);
      default:
        return null;
    }
  }
}

/** Encodes PCM16 LE (8 kHz mono) into the terminal's codec; G.711A unless the terminal is known to use another. */
export class AudioEncoder {
  private readonly g726 = new G726State();
  private readonly ima: ImaState = { predictor: 0, index: 0 };

  constructor(
    readonly payloadType: number = AudioPayload.G711A,
    readonly hisi = false,
  ) {}

  encode(pcm: Buffer): Buffer {
    const n = pcm.length >> 1;
    let body: Buffer;
    switch (this.payloadType) {
      case AudioPayload.G711U:
      case AudioPayload.G711A: {
        body = Buffer.alloc(n);
        // µ-law output is rare for talk; terminals that send µ-law accept A-law on most firmware, but stay faithful.
        for (let i = 0; i < n; i++) body[i] = this.payloadType === AudioPayload.G711A ? linearToAlaw(pcm.readInt16LE(i * 2)) : linearToUlaw(pcm.readInt16LE(i * 2));
        break;
      }
      case AudioPayload.G726: {
        body = Buffer.alloc(Math.ceil(n / 2));
        for (let i = 0; i < n; i += 2) {
          const lo = g726Encode4(this.g726, pcm.readInt16LE(i * 2));
          const hi = i + 1 < n ? g726Encode4(this.g726, pcm.readInt16LE(i * 2 + 2)) : 0;
          body[i >> 1] = lo | (hi << 4);
        }
        break;
      }
      case AudioPayload.ADPCM:
        body = adpcmEncode(pcm, this.ima);
        break;
      default:
        body = Buffer.alloc(0);
    }
    return this.hisi ? addHisi(body) : body;
  }
}

export function linearToUlaw(pcm: number): number {
  const BIAS = 0x84;
  let mask: number;
  if (pcm < 0) {
    pcm = BIAS - pcm;
    mask = 0x7f;
  } else {
    pcm += BIAS;
    mask = 0xff;
  }
  if (pcm > 0x7fff) pcm = 0x7fff;
  let seg = 0;
  while (seg < 8 && pcm > SEG_END[seg]) seg++;
  if (seg >= 8) return 0x7f ^ mask;
  return ((seg << 4) | ((pcm >> (seg + 3)) & 0x0f)) ^ mask;
}

/** One JT/T 1078 audio packet (atomic, data type 3) from the platform to the terminal. */
export function encodeAudioPacket(p: { sequence: number; payloadType: number; sim: string; simLength: 6 | 10; channel: number; timestamp: number; body: Buffer }): Buffer {
  const simDigits = p.sim.padStart(p.simLength * 2, '0').slice(-p.simLength * 2);
  const head = Buffer.alloc(8 + p.simLength + 2 + 8 + 2);
  head.writeUInt32BE(0x30316364, 0);
  head[4] = 0x81;
  head[5] = 0x80 | (p.payloadType & 0x7f);
  head.writeUInt16BE(p.sequence & 0xffff, 6);
  Buffer.from(simDigits, 'hex').copy(head, 8);
  head[8 + p.simLength] = p.channel;
  head[8 + p.simLength + 1] = 0x30; // audio, atomic
  head.writeBigUInt64BE(BigInt(Math.max(0, Math.floor(p.timestamp))), 8 + p.simLength + 2);
  head.writeUInt16BE(p.body.length, 8 + p.simLength + 10);
  return Buffer.concat([head, p.body]);
}
