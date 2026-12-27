import { Logger } from '@nestjs/common';
import { createServer as createHttpServer, IncomingMessage, Server as HttpServer, ServerResponse } from 'node:http';
import { createServer, Server, Socket } from 'node:net';
import { AudioEncoder, audioName, AudioPayload, encodeAudioPacket, isSupportedAudio, TALK_FRAME_SAMPLES } from './audio-codec';
import { MediaHub } from './hub';
import { Jt1078Reassembler, Jt1078Splitter, mediaKind } from './packet';
import { MediaStream } from './stream';

/** Media connections that never match a requested stream are closed after this many packets. */
const UNKNOWN_PACKET_LIMIT = 300;
const MEDIA_SOCKET_IDLE_MS = 60_000;
const SWEEP_MS = 5_000;

/**
 * JT/T 1078 media endpoint inside the gateway process:
 *  - TCP `MEDIA_PORT` (public): dashcams push RTP-like packets after 0x9101 / 0x9201;
 *  - HTTP on 127.0.0.1 `MEDIA_HTTP_PORT` (private): `GET /live/<sessionId>.flv` (HTTP-FLV) and
 *    `GET /status/<sessionId>` (JSON), proxied by the API, which authenticates viewers.
 */
export class MediaServer {
  private readonly logger = new Logger('Media');
  private tcp: Server | null = null;
  private http: HttpServer | null = null;
  private sweeper: NodeJS.Timeout | null = null;
  /** Stream id → media sockets feeding it. */
  private readonly sockets = new Map<string, Set<Socket>>();
  readonly stats = { connections: 0, packets: 0, dropped: 0, unknown: 0 };

  constructor(readonly hub: MediaHub) {}

  /** Bound ports (tests use 0). */
  get ports(): { media: number | null; http: number | null } {
    const port = (s: Server | HttpServer | null) => {
      const a = s?.address();
      return a && typeof a === 'object' ? a.port : null;
    };
    return { media: port(this.tcp), http: port(this.http) };
  }

  async listen(mediaPort: number, httpPort: number, httpHost = '127.0.0.1'): Promise<void> {
    this.tcp = createServer((socket) => this.acceptMedia(socket));
    this.tcp.maxConnections = 200;
    this.http = createHttpServer((req, res) => this.onHttp(req, res));
    await new Promise<void>((resolve, reject) => {
      this.tcp!.once('error', reject);
      this.tcp!.listen(mediaPort, () => resolve());
    });
    await new Promise<void>((resolve, reject) => {
      this.http!.once('error', reject);
      this.http!.listen(httpPort, httpHost, () => resolve());
    });
    this.sweeper = setInterval(() => this.hub.sweep(), SWEEP_MS);
    this.sweeper.unref();
  }

  async close(): Promise<void> {
    if (this.sweeper) clearInterval(this.sweeper);
    for (const s of this.hub.list()) this.hub.close(s.id, 'shutdown');
    for (const set of this.sockets.values()) for (const s of set) s.destroy();
    await Promise.all(
      [this.tcp, this.http].map((s) => new Promise<void>((resolve) => (s ? s.close(() => resolve()) : resolve()))),
    );
  }

  /** Called by the hub's onStop: disconnect the device's media sockets for that stream. */
  dropStream(stream: MediaStream): void {
    for (const s of this.sockets.get(stream.id) ?? []) s.destroy();
    this.sockets.delete(stream.id);
  }

  private acceptMedia(socket: Socket): void {
    this.stats.connections++;
    const splitter = new Jt1078Splitter();
    const reassembler = new Jt1078Reassembler();
    /** Logical channel → stream this connection feeds. */
    const bound = new Map<number, MediaStream>();
    let unknown = 0;
    socket.setTimeout(MEDIA_SOCKET_IDLE_MS, () => socket.destroy());
    socket.on('error', () => undefined);
    socket.on('close', () => {
      this.stats.connections--;
      for (const stream of bound.values()) this.sockets.get(stream.id)?.delete(socket);
    });
    socket.on('data', (chunk) => {
      let packets;
      try {
        packets = splitter.push(chunk);
      } catch (error) {
        this.logger.warn(`Media parse error from ${socket.remoteAddress}: ${(error as Error).message}`);
        socket.destroy();
        return;
      }
      this.stats.dropped = splitter.dropped;
      for (const p of packets) {
        this.stats.packets++;
        let stream = bound.get(p.channel);
        if (stream && stream.state === 'closed') {
          socket.destroy();
          return;
        }
        if (!stream) {
          const busy = new Set([...this.sockets.entries()].filter(([, set]) => set.size).map(([id]) => id));
          stream = this.hub.bind(p.sim, p.channel, busy, mediaKind(p.dataType)) ?? undefined;
          if (!stream) {
            this.stats.unknown++;
            if (++unknown >= UNKNOWN_PACKET_LIMIT) {
              this.logger.warn(`Closing media from ${p.sim} ch${p.channel}: no stream was requested`);
              socket.destroy();
              return;
            }
            continue;
          }
          bound.set(p.channel, stream);
          if (stream.kind === 'talk') stream.link = { socket, sim: p.sim, simLength: splitter.simLength ?? 6 };
          const set = this.sockets.get(stream.id) ?? new Set<Socket>();
          set.add(socket);
          this.sockets.set(stream.id, set);
          this.logger.log(`Media for ${stream.id} (${p.sim} ch${p.channel}) from ${socket.remoteAddress}`);
        }
        const frame = reassembler.push(p);
        if (frame) stream.push(frame);
      }
    });
  }

  private onHttp(req: IncomingMessage, res: ServerResponse): void {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const talkIn = /^\/talk\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
    if (talkIn && req.method === 'POST') return this.onTalkUpload(talkIn[1], req, res);
    const audio = /^\/audio\/([A-Za-z0-9_-]+)\.pcm$/.exec(url.pathname);
    if (audio && req.method === 'GET') return this.onListen(audio[1], req, res);
    const hls = /^\/hls\/([A-Za-z0-9_-]+)\/(index\.m3u8|(\d{1,9})\.ts)$/.exec(url.pathname);
    if (hls && req.method === 'GET') return void this.onHls(hls[1], hls[3] === undefined ? null : Number(hls[3]), res);
    const live = /^\/live\/([A-Za-z0-9_-]+)\.flv$/.exec(url.pathname);
    const status = /^\/status\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
    if (req.method !== 'GET' || (!live && !status)) return json(res, 404, { message: 'Not found' });
    const id = (live ?? status)![1];
    const stream = this.hub.get(id);
    if (status) {
      if (!stream) return json(res, 404, { message: 'Stream ended' });
      return json(res, 200, { state: stream.state, codec: stream.codec, viewers: stream.viewerCount, frames: stream.frames });
    }
    if (!stream || stream.state === 'closed') return json(res, 404, { code: 'STREAM_ENDED', message: 'This video stream has ended' });
    if (stream.codec === 'h265') return json(res, 415, { code: 'CODEC_UNSUPPORTED', message: 'This camera sends H.265 video, which the web player cannot show. Set the dashcam to H.264.' });
    res.writeHead(200, { 'Content-Type': 'video/x-flv', 'Cache-Control': 'no-cache, no-store, no-transform', Connection: 'close' });
    res.flushHeaders();
    this.hub.attachViewer(id, res);
    const leave = () => this.hub.detachViewer(id, res);
    res.on('close', leave);
    req.on('close', leave);
  }

  /**
   * HLS for iPhones: `GET /hls/<sessionId>/index.m3u8` and `/hls/<sessionId>/<n>.ts`. The first playlist request
   * waits up to 12 s for two segments, so the player does not give up while the dashcam starts.
   */
  private async onHls(id: string, seq: number | null, res: ServerResponse): Promise<void> {
    const stream = this.hub.touchHls(id);
    if (!stream || stream.kind === 'talk') return json(res, 404, { code: 'STREAM_ENDED', message: 'This video stream has ended' });
    if (stream.codec === 'h265') return json(res, 415, { code: 'CODEC_UNSUPPORTED', message: 'This camera sends H.265 video, which cannot be played here. Set the dashcam to H.264.' });
    const hls = stream.enableHls();
    if (seq !== null) {
      const data = hls.segment(seq);
      if (!data) return json(res, 404, { message: 'Segment not available' });
      res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': data.length, 'Cache-Control': 'no-cache' });
      res.end(data);
      return;
    }
    for (let waited = 0; !hls.ready && waited < 12_000 && stream.state !== 'closed'; waited += 250) await new Promise((r) => setTimeout(r, 250));
    const current = stream.hls;
    if (!current?.ready) return json(res, 404, { code: 'STREAM_STARTING', message: 'The dashcam has not sent video yet' });
    const body = current.playlist();
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-cache, no-store' });
    res.end(body);
  }

  /** Cab listen-in: raw PCM16 LE 8 kHz mono, as long as the talk stream runs. */
  private onListen(id: string, req: IncomingMessage, res: ServerResponse): void {
    const stream = this.hub.get(id);
    if (!stream || stream.state === 'closed' || stream.kind !== 'talk') return json(res, 404, { code: 'STREAM_ENDED', message: 'This audio session has ended' });
    res.writeHead(200, { 'Content-Type': 'audio/L16;rate=8000;channels=1', 'Cache-Control': 'no-cache, no-store, no-transform', Connection: 'close' });
    res.flushHeaders();
    this.hub.attachAudio(id, res);
    const leave = () => this.hub.detachAudio(id, res);
    res.on('close', leave);
    req.on('close', leave);
  }

  /** Two-way talk: PCM16 LE 8 kHz mono from the browser, sent to the terminal in its own codec. */
  private onTalkUpload(id: string, req: IncomingMessage, res: ServerResponse): void {
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > TALK_MAX_UPLOAD) {
        json(res, 413, { message: 'Audio chunk too large' });
        req.destroy();
        return;
      }
      parts.push(c);
    });
    req.on('end', () => {
      if (res.headersSent) return;
      const r = this.sendTalk(id, Buffer.concat(parts));
      json(res, r.ok ? 200 : r.status, r.ok ? { frames: r.frames } : { code: r.code, message: r.message });
    });
  }

  /** Encodes PCM16 into the terminal's codec and writes 40 ms JT/T 1078 audio packets on its media connection. */
  sendTalk(id: string, pcm: Buffer): { ok: true; frames: number } | { ok: false; status: number; code: string; message: string } {
    const stream = this.hub.get(id);
    if (!stream || stream.state === 'closed' || stream.kind !== 'talk') return { ok: false, status: 404, code: 'STREAM_ENDED', message: 'This talk session has ended' };
    const link = stream.link;
    if (!link || link.socket.destroyed) return { ok: false, status: 409, code: 'NOT_CONNECTED', message: 'The dashcam has not opened its audio connection yet. Try again in a few seconds.' };
    // Answer in the terminal's own codec. The browser's microphone usually starts before the first cab-audio frame
    // arrives, so the codec (and HiSilicon header) is re-checked on every upload instead of fixed on the first one.
    const payload = stream.audioPayload !== null && isSupportedAudio(stream.audioPayload) ? stream.audioPayload : AudioPayload.G711A;
    const hisi = stream.audioDecoder.hisi;
    if (!stream.talkEncoder || stream.talkEncoder.payloadType !== payload || stream.talkEncoder.hisi !== hisi) {
      this.logger.log(`Talk ${id}: voice to ${stream.uniqueId} ch${stream.channel} as ${audioName(payload)}${hisi ? ' with HiSilicon header' : ''}${stream.audioPayload === null ? ' (no cab audio from the dashcam yet)' : ''}`);
      stream.talkEncoder = new AudioEncoder(payload, hisi);
    }
    const enc = stream.talkEncoder;
    stream.talkUploads++;
    for (let o = 0; o + 1 < pcm.length; o += 2) stream.talkPeak = Math.max(stream.talkPeak, Math.abs(pcm.readInt16LE(o)));
    // Whole 40 ms frames only (320 samples, e.g. 320 bytes of G.711A), as the terminal sends them: its audio chip drops
    // odd-sized frames. The remainder waits for the next upload. Timestamps are wall-clock ms like the terminal's own.
    const step = TALK_FRAME_SAMPLES * 2;
    const all = stream.talkRest.length ? Buffer.concat([stream.talkRest, pcm]) : pcm;
    const whole = all.length - (all.length % step);
    stream.talkRest = Buffer.from(all.subarray(whole));
    let frames = 0;
    for (let o = 0; o < whole; o += step) {
      const body = enc.encode(all.subarray(o, o + step));
      if (!body.length) continue;
      const now = Date.now();
      // Paced 40 ms apart; re-anchored on the clock after a pause or when running ahead.
      stream.talkClock = stream.talkClock && Math.abs(now - stream.talkClock) < 1_000 ? stream.talkClock + TALK_FRAME_SAMPLES / 8 : now;
      link.socket.write(encodeAudioPacket({ sequence: stream.talkSequence++, payloadType: enc.payloadType, sim: link.sim, simLength: link.simLength, channel: stream.channel, timestamp: stream.talkClock, body }));
      frames++;
    }
    stream.talkPacketsSent += frames;
    stream.lastFrameAt = Math.max(stream.lastFrameAt, Date.now());
    return { ok: true, frames };
  }
}

export const TALK_MAX_UPLOAD = 64 * 1024;

function json(res: ServerResponse, statusCode: number, body: unknown): void {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}
