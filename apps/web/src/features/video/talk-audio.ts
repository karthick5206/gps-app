/**
 * Browser side of dashcam cab audio (listen-in / two-way talk). The server speaks raw PCM16 little-endian, 8 kHz mono
 * in both directions; these helpers convert to and from Web Audio float samples.
 */

import { pcm16ToFloat, resampleLinear, TALK_RATE } from './talk-pcm';

export { floatToPcm16, toBase64 } from './talk-pcm';
import { floatToPcm16 } from './talk-pcm';

/**
 * Plays a stream of PCM16 chunks with a small jitter buffer. Create it inside the click handler (before any await) and
 * call resume(): browsers start an AudioContext made outside a user gesture "suspended" (silent). Samples are resampled
 * to the context's own rate, since not every browser accepts 8 kHz AudioBuffers.
 */
export class PcmPlayer {
  private readonly ctx: AudioContext;
  private next = 0;
  private rest: Uint8Array<ArrayBuffer> = new Uint8Array(0);

  constructor() {
    this.ctx = new AudioContext();
  }

  /** Starts the audio output; call from the click handler. */
  resume(): Promise<void> {
    return this.ctx.state === 'running' ? Promise.resolve() : this.ctx.resume().catch(() => undefined);
  }

  get state(): AudioContextState {
    return this.ctx.state;
  }

  push(chunk: Uint8Array): void {
    const joined = this.rest.length ? concat(this.rest, chunk) : chunk;
    const { samples, rest } = pcm16ToFloat(joined);
    this.rest = rest;
    if (!samples.length) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
    const out = resampleLinear(samples, TALK_RATE, this.ctx.sampleRate);
    const buf = this.ctx.createBuffer(1, out.length, this.ctx.sampleRate);
    buf.copyToChannel(out, 0);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.ctx.destination);
    const now = this.ctx.currentTime;
    // Restart 150 ms ahead after a gap; never let the queue grow past ~1 s (catch up instead of drifting behind).
    if (this.next < now || this.next - now > 1) this.next = now + 0.15;
    src.start(this.next);
    this.next += buf.duration;
  }

  close(): void {
    void this.ctx.close().catch(() => undefined);
  }
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

/** Microphone → PCM16 8 kHz chunks every `intervalMs`. */
export class MicCapture {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: ScriptProcessorNode | null = null;
  private pending: Uint8Array[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly onChunk: (pcm: Uint8Array) => void,
    private readonly intervalMs = 250,
  ) {}

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    this.ctx = new AudioContext();
    const source = this.ctx.createMediaStreamSource(this.stream);
    this.node = this.ctx.createScriptProcessor(4096, 1, 1);
    const rate = this.ctx.sampleRate;
    this.node.onaudioprocess = (e) => this.pending.push(floatToPcm16(e.inputBuffer.getChannelData(0), rate));
    source.connect(this.node);
    // A ScriptProcessor only runs while connected to the output; its output buffer stays silent.
    this.node.connect(this.ctx.destination);
    this.timer = setInterval(() => this.flush(), this.intervalMs);
  }

  private flush(): void {
    if (!this.pending.length) return;
    const size = this.pending.reduce((s, b) => s + b.length, 0);
    const out = new Uint8Array(size);
    let o = 0;
    for (const b of this.pending) {
      out.set(b, o);
      o += b.length;
    }
    this.pending = [];
    this.onChunk(out);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.node?.disconnect();
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.stream = null;
    this.node = null;
    this.pending = [];
  }
}
