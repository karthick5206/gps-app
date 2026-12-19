import {
  addHisi,
  alawToLinear,
  AudioDecoder,
  AudioEncoder,
  AudioPayload,
  encodeAudioPacket,
  G726State,
  g726Decode4,
  g726Encode4,
  hasHisiHeader,
  linearToAlaw,
  linearToUlaw,
  ulawToLinear,
} from './audio-codec';
import { MediaHub } from './hub';
import { parsePacketAt } from './packet';

/** 8 kHz PCM16 LE sine. */
function sine(samples: number, freq = 440, amp = 8000): Buffer {
  const b = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) b.writeInt16LE(Math.round(amp * Math.sin((2 * Math.PI * freq * i) / 8000)), i * 2);
  return b;
}

/** Signal-to-noise ratio in dB, skipping the first `skip` samples (codec warm-up). */
function snr(ref: Buffer, out: Buffer, skip = 0): number {
  let sig = 0;
  let noise = 0;
  const n = Math.min(ref.length, out.length) >> 1;
  for (let i = skip; i < n; i++) {
    const a = ref.readInt16LE(i * 2);
    const d = a - out.readInt16LE(i * 2);
    sig += a * a;
    noise += d * d;
  }
  return 10 * Math.log10(sig / Math.max(1, noise));
}

describe('G.711', () => {
  it('A-law and µ-law round-trip within quantisation error', () => {
    for (const v of [0, 100, -100, 1000, -1000, 8000, -8000, 30000, -30000]) {
      expect(Math.abs(alawToLinear(linearToAlaw(v)) - v)).toBeLessThanOrEqual(Math.max(16, Math.abs(v) / 16));
      expect(Math.abs(ulawToLinear(linearToUlaw(v)) - v)).toBeLessThanOrEqual(Math.max(16, Math.abs(v) / 16));
    }
  });

  it('decodes a G.711A frame to PCM of twice the length', () => {
    const enc = new AudioEncoder(AudioPayload.G711A);
    const pcm = sine(320);
    const body = enc.encode(pcm);
    expect(body.length).toBe(320);
    const out = new AudioDecoder().decode(AudioPayload.G711A, body)!;
    expect(out.length).toBe(640);
    expect(snr(pcm, out)).toBeGreaterThan(25);
  });
});

describe('ADPCM and G.726', () => {
  it('IMA ADPCM round-trips a tone', () => {
    const pcm = sine(1600);
    const enc = new AudioEncoder(AudioPayload.ADPCM);
    const dec = new AudioDecoder();
    const out: Buffer[] = [];
    for (let o = 0; o < pcm.length; o += 640) out.push(dec.decode(AudioPayload.ADPCM, enc.encode(pcm.subarray(o, o + 640)))!);
    expect(snr(pcm, Buffer.concat(out), 40)).toBeGreaterThan(15);
  });

  it('G.726-32 encoder and decoder track each other', () => {
    const pcm = sine(4000);
    const es = new G726State();
    const ds = new G726State();
    const out = Buffer.alloc(pcm.length);
    for (let i = 0; i < pcm.length >> 1; i++) out.writeInt16LE(g726Decode4(ds, g726Encode4(es, pcm.readInt16LE(i * 2))), i * 2);
    expect(snr(pcm, out, 200)).toBeGreaterThan(15);
  });

  it('packs G.726 two samples per byte', () => {
    const body = new AudioEncoder(AudioPayload.G726).encode(sine(320));
    expect(body.length).toBe(160);
    expect(new AudioDecoder().decode(AudioPayload.G726, body)!.length).toBe(640);
  });
});

describe('HiSilicon header', () => {
  it('is detected, stripped and mirrored on the way back', () => {
    const body = Buffer.alloc(160, 0xd5);
    const framed = addHisi(body);
    expect(hasHisiHeader(framed)).toBe(true);
    expect(hasHisiHeader(body)).toBe(false);
    const dec = new AudioDecoder();
    expect(dec.decode(AudioPayload.G711A, framed)!.length).toBe(320);
    expect(dec.hisi).toBe(true);
    const back = new AudioEncoder(AudioPayload.G711A, dec.hisi).encode(sine(160));
    expect(hasHisiHeader(back)).toBe(true);
  });
});

describe('encodeAudioPacket', () => {
  it('builds a packet the 1078 parser reads back', () => {
    const body = Buffer.alloc(320, 0x55);
    const pkt = encodeAudioPacket({ sequence: 7, payloadType: AudioPayload.G711A, sim: '14800018486', simLength: 6, channel: 1, timestamp: 1234, body });
    const r = parsePacketAt(pkt, 0, 6);
    expect(r).not.toBeNull();
    expect(r).not.toBe('bad');
    const p = (r as Exclude<typeof r, null | 'bad'>).packet;
    expect(p).toMatchObject({ payloadType: 6, sequence: 7, sim: '14800018486', channel: 1, dataType: 3, subpackage: 0, timestamp: 1234 });
    expect(p.body.equals(body)).toBe(true);
  });
});

describe('talk streams', () => {
  it('bind audio connections to the talk stream, video to live, on the same channel', () => {
    const hub = new MediaHub({ maxStreams: 10 });
    const live = hub.open({ uniqueId: '14800018486', channel: 1, kind: 'live', streamType: 'sub' }).stream;
    const talk = hub.open({ uniqueId: '14800018486', channel: 1, kind: 'talk', streamType: 'main' }).stream;
    expect(talk.id.startsWith('t')).toBe(true);
    expect(hub.bind('14800018486', 1, new Set(), 'audio')).toBe(talk);
    expect(hub.bind('14800018486', 1, new Set(), 'video')).toBe(live);
  });

  it('decode the terminal audio for listeners', () => {
    const hub = new MediaHub({ maxStreams: 10 });
    const talk = hub.open({ uniqueId: '1', channel: 1, kind: 'talk', streamType: 'main' }).stream;
    const got: Buffer[] = [];
    const sink = { write: (b: Buffer) => (got.push(b), true), end: () => undefined, destroy: () => undefined, writableLength: 0 };
    hub.attachAudio(talk.id, sink);
    expect(talk.viewerCount).toBe(1);
    talk.push({ sim: '1', channel: 1, payloadType: AudioPayload.G711A, kind: 'audio', dataType: 3, timestamp: 0, data: Buffer.alloc(160, 0xd5) });
    talk.push({ sim: '1', channel: 1, payloadType: 98, kind: 'video', dataType: 0, timestamp: 0, data: Buffer.alloc(10) });
    expect(got).toHaveLength(1);
    expect(got[0].length).toBe(320);
    expect(talk.audioPayload).toBe(AudioPayload.G711A);
    expect(talk.state).toBe('streaming');
  });
});
