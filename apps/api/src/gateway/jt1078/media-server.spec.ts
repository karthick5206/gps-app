import { get, request } from 'node:http';
import { connect } from 'node:net';
import { AudioPayload, encodeAudioPacket } from './audio-codec';
import { MediaHub } from './hub';
import { MediaServer } from './media-server';

/** Atomic I-frame packet (SIM 013912345678, channel 1) carrying SPS + PPS + IDR. */
function keyframePacket(seq: number, ts: number): Buffer {
  const body = Buffer.concat([Buffer.from('00000001', 'hex'), Buffer.from('6742c01e95a0280f68', 'hex'), Buffer.from('0000000168ce3c80', 'hex'), Buffer.from('000000016588', 'hex'), Buffer.alloc(20, 0xaa)]);
  const h = Buffer.alloc(30);
  h.writeUInt32BE(0x30316364, 0);
  h[4] = 0x81;
  h[5] = 0x80 | 98;
  h.writeUInt16BE(seq, 6);
  Buffer.from('013912345678', 'hex').copy(h, 8);
  h[14] = 1;
  h[15] = 0x00;
  h.writeBigUInt64BE(BigInt(ts), 16);
  h.writeUInt16BE(body.length, 28);
  return Buffer.concat([h, body]);
}

describe('MediaServer (sockets)', () => {
  it('streams device media to an HTTP-FLV viewer and reports status', async () => {
    const hub = new MediaHub({ maxStreams: 2 });
    const server = new MediaServer(hub);
    await server.listen(0, 0);
    try {
      const { stream } = hub.open({ uniqueId: '13912345678', channel: 1, kind: 'live', streamType: 'sub' });
      const { media, http } = server.ports;

      const flv = new Promise<Buffer>((resolve, reject) => {
        get({ host: '127.0.0.1', port: http!, path: `/live/${stream.id}.flv` }, (res) => {
          expect(res.statusCode).toBe(200);
          expect(res.headers['content-type']).toBe('video/x-flv');
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => {
            chunks.push(c);
            const all = Buffer.concat(chunks);
            if (all.length > 13 + 15 + 20) {
              res.destroy();
              resolve(all);
            }
          });
        }).on('error', reject);
      });
      await new Promise((r) => setTimeout(r, 50));
      const device = connect(media!, '127.0.0.1');
      await new Promise((r) => device.once('connect', r));
      device.write(keyframePacket(1, 1000));
      const bytes = await flv;
      expect(bytes.subarray(0, 3).toString()).toBe('FLV');
      expect(bytes[13]).toBe(9); // first tag is video (AVC sequence header)

      const status = await new Promise<string>((resolve) =>
        get({ host: '127.0.0.1', port: http!, path: `/status/${stream.id}` }, (res) => {
          let s = '';
          res.on('data', (c) => (s += c));
          res.on('end', () => resolve(s));
        }),
      );
      expect(JSON.parse(status)).toMatchObject({ state: 'streaming', codec: 'h264', frames: 1 });
      device.destroy();
    } finally {
      await server.close();
    }
  });

  it('talk: plays the cab audio to a listener and sends the user\'s voice back to the dashcam', async () => {
    const hub = new MediaHub({ maxStreams: 2 });
    const server = new MediaServer(hub);
    await server.listen(0, 0);
    try {
      const { stream } = hub.open({ uniqueId: '13912345678', channel: 1, kind: 'talk', streamType: 'main' });
      const { media, http } = server.ports;
      const heard = new Promise<Buffer>((resolve, reject) => {
        get({ host: '127.0.0.1', port: http!, path: `/audio/${stream.id}.pcm` }, (res) => {
          expect(res.statusCode).toBe(200);
          res.once('data', (c: Buffer) => {
            res.destroy();
            resolve(c);
          });
        }).on('error', reject);
      });
      await new Promise((r) => setTimeout(r, 50));
      const device = connect(media!, '127.0.0.1');
      await new Promise((r) => device.once('connect', r));
      const fromPlatform: Buffer[] = [];
      device.on('data', (c: Buffer) => fromPlatform.push(c));
      device.write(encodeAudioPacket({ sequence: 1, payloadType: AudioPayload.G711A, sim: '13912345678', simLength: 6, channel: 1, timestamp: 40, body: Buffer.alloc(320, 0xd5) }));
      expect((await heard).length).toBe(640);

      const pcm = Buffer.alloc(640 * 3);
      const reply = await new Promise<{ code: number; body: string }>((resolve, reject) => {
        const req = request({ host: '127.0.0.1', port: http!, path: `/talk/${stream.id}`, method: 'POST' }, (res) => {
          let b = '';
          res.on('data', (c) => (b += c));
          res.on('end', () => resolve({ code: res.statusCode!, body: b }));
        });
        req.on('error', reject);
        req.end(pcm);
      });
      expect(reply.code).toBe(200);
      expect(JSON.parse(reply.body)).toEqual({ frames: 3 });
      await new Promise((r) => setTimeout(r, 50));
      const sent = Buffer.concat(fromPlatform);
      expect(sent.length).toBe(3 * (30 - 4 + 320));
      expect(sent.subarray(0, 4).toString()).toBe('01cd');
      expect(sent[15]).toBe(0x30);
      device.destroy();
    } finally {
      await server.close();
    }
  });

  it("talk: the voice follows the dashcam's codec once its cab audio arrives (mic started first)", () => {
    const hub = new MediaHub({ maxStreams: 2 });
    const server = new MediaServer(hub);
    const { stream } = hub.open({ uniqueId: '13912345678', channel: 1, kind: 'talk', streamType: 'main' });
    const written: Buffer[] = [];
    stream.link = { socket: { write: (b: Buffer) => written.push(b) > 0, destroyed: false }, sim: '13912345678', simLength: 6 };
    // No cab audio yet: G.711A.
    expect(server.sendTalk(stream.id, Buffer.alloc(640))).toEqual({ ok: true, frames: 1 });
    expect(written[0]![5]! & 0x7f).toBe(AudioPayload.G711A);
    // The dashcam turns out to speak G.726: the next upload is G.726, not G.711A for the rest of the session.
    stream.audioPayload = AudioPayload.G726;
    expect(server.sendTalk(stream.id, Buffer.alloc(640))).toEqual({ ok: true, frames: 1 });
    expect(written[1]![5]! & 0x7f).toBe(AudioPayload.G726);
    expect(written[1]!.length).toBe(30 - 4 + 160);
    expect([stream.talkUploads, stream.talkPacketsSent]).toEqual([2, 2]);
    hub.close(stream.id, 'test');
  });

  it('talk: only whole 40 ms frames go to the dashcam (the remainder waits), with wall-clock timestamps', () => {
    const hub = new MediaHub({ maxStreams: 2 });
    const server = new MediaServer(hub);
    const { stream } = hub.open({ uniqueId: '13912345678', channel: 2, kind: 'talk', streamType: 'main' });
    const written: Buffer[] = [];
    stream.link = { socket: { write: (b: Buffer) => written.push(b) > 0, destroyed: false }, sim: '13912345678', simLength: 6 };
    stream.audioPayload = AudioPayload.G711A;
    const voice = Buffer.alloc(700);
    voice.writeInt16LE(12000, 0);
    expect(server.sendTalk(stream.id, voice)).toEqual({ ok: true, frames: 1 }); // 640 sent, 60 kept
    expect(server.sendTalk(stream.id, Buffer.alloc(580))).toEqual({ ok: true, frames: 1 }); // 60 + 580 = one frame
    expect(server.sendTalk(stream.id, Buffer.alloc(100))).toEqual({ ok: true, frames: 0 });
    expect(written.map((b) => b.readUInt16BE(24))).toEqual([320, 320]);
    const ts = written.map((b) => Number(b.readBigUInt64BE(16)));
    expect(Math.abs(ts[0]! - Date.now())).toBeLessThan(5_000);
    expect(ts[1]! - ts[0]!).toBe(40);
    expect(stream.talkPeak).toBe(12000);
    hub.close(stream.id, 'test');
  });

  it('answers 404 for unknown streams', async () => {
    const server = new MediaServer(new MediaHub({ maxStreams: 1 }));
    await server.listen(0, 0);
    try {
      const code = await new Promise<number>((resolve) => get({ host: '127.0.0.1', port: server.ports.http!, path: '/live/nope.flv' }, (res) => resolve(res.statusCode!)));
      expect(code).toBe(404);
    } finally {
      await server.close();
    }
  });
});
