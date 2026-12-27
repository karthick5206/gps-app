import { annexB, crc32mpeg, HlsSegmenter, TsMuxer } from './hls';

const sps = Buffer.from([0x67, 0x42, 0x00, 0x1e]);
const pps = Buffer.from([0x68, 0xce, 0x3c, 0x80]);
const au = (timestamp: number, keyframe: boolean) => ({ timestamp, keyframe, nals: [Buffer.alloc(900, keyframe ? 0x65 : 0x41)] });

describe('iPhone HLS', () => {
  it('CRC-32/MPEG-2 matches the standard check value', () => {
    expect(crc32mpeg(Buffer.from('123456789'))).toBe(0x0376e6e7);
  });

  it('puts SPS and PPS before a keyframe only', () => {
    expect(annexB(au(0, true), sps, pps).indexOf(sps)).toBeGreaterThan(0);
    expect(annexB(au(0, false), sps, pps).indexOf(sps)).toBe(-1);
  });

  it('writes whole 188-byte TS packets with the sync byte', () => {
    const m = new TsMuxer();
    const b = Buffer.concat([m.tables(), m.video(annexB(au(0, true), sps, pps), 0, true)]);
    expect(b.length % 188).toBe(0);
    for (let i = 0; i < b.length; i += 188) expect(b[i]).toBe(0x47);
  });

  it('cuts segments at keyframes and is ready after two', () => {
    const h = new HlsSegmenter();
    h.push(au(0, false), sps, pps); // ignored until a keyframe
    for (let t = 0; t <= 6_000; t += 100) h.push(au(t, t % 2_000 === 0), sps, pps);
    expect(h.ready).toBe(true);
    const pl = h.playlist();
    expect(pl).toContain('#EXTM3U');
    expect(pl).toContain('0.ts');
    expect(pl).toMatch(/#EXTINF:2\.0\d\d,/);
    const seg = h.segment(0)!;
    expect(seg.length % 188).toBe(0);
    expect(h.segment(99)).toBeNull();
  });
});
