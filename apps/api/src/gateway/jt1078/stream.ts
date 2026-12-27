import { AvcAccessUnit, AvcParser, flvHeader, flvTag, FlvTagType, avcNaluBody } from './flv';
import { Jt1078Frame, Jt1078PayloadType } from './packet';
import { AudioDecoder, AudioEncoder } from './audio-codec';
import { HlsSegmenter } from './hls';

export type VideoCodec = 'unknown' | 'h264' | 'h265';
/** `talk`: cab listen-in or two-way talk (audio only, PCM16 8 kHz to the browser, see audio-codec.ts). */
export type StreamKind = 'live' | 'playback' | 'talk';
export type StreamState = 'starting' | 'streaming' | 'closed';

/** Where FLV bytes go (an HTTP response in production, a fake in tests). */
export interface FlvSink {
  write(chunk: Buffer): boolean;
  end(): void;
  destroy(): void;
  readonly writableLength: number;
}

interface Viewer {
  sink: FlvSink;
  started: boolean;
  base: number;
  last: number;
}

/** GOP cache bounds: a late joiner starts at the latest keyframe without unbounded memory. */
const GOP_MAX_FRAMES = 400;
const GOP_MAX_BYTES = 6 * 1024 * 1024;
/** A viewer this far behind (bytes queued in the socket) is dropped instead of buffering without limit. */
const VIEWER_MAX_BACKLOG = 4 * 1024 * 1024;

/**
 * One device stream (live or playback of one channel) fanned out to any number of HTTP-FLV viewers. Viewers that join
 * late get the FLV header, the AVC sequence header and the cached GOP from the latest keyframe.
 */
export class MediaStream {
  codec: VideoCodec = 'unknown';
  state: StreamState = 'starting';
  readonly createdAt = Date.now();
  lastFrameAt = 0;
  frames = 0;
  bytes = 0;
  private readonly avc = new AvcParser();
  private seqHeader: Buffer | null = null;
  private gop: AvcAccessUnit[] = [];
  private gopBytes = 0;
  private readonly viewers = new Set<Viewer>();
  /** Talk streams: browsers listening (raw PCM16 LE 8 kHz mono). */
  private readonly audioSinks = new Set<FlvSink>();
  /** Talk streams: the terminal's audio codec (1078 payload type) once its first audio frame arrived. */
  audioPayload: number | null = null;
  readonly audioDecoder = new AudioDecoder();
  /** Talk streams: the media connection to send the platform's voice back on. */
  link: { socket: { write(b: Buffer): boolean; destroyed: boolean }; sim: string; simLength: 6 | 10 } | null = null;
  talkEncoder: AudioEncoder | null = null;
  /** listen = cab audio only (data type 3); talk = two-way intercom (data type 2). */
  talkMode: 'listen' | 'talk' = 'listen';
  talkSequence = 0;
  talkClock = 0;
  /** Talk streams: PCM bytes short of a whole 40 ms frame, carried into the next upload (terminals want fixed frames). */
  talkRest: Buffer = Buffer.alloc(0);
  /** Talk streams: voice uploads from the browser and 1078 audio packets written to the terminal (close log). */
  talkUploads = 0;
  talkPacketsSent = 0;
  /** Talk streams: loudest voice sample received from the browser (0 = the microphone sent silence). */
  talkPeak = 0;
  /** iPhone viewers: HLS cut from the same access units, made on the first HLS request. */
  hls: HlsSegmenter | null = null;
  /** Called when the codec is unsupported (the hub closes the stream). */
  onUnsupported: (() => void) | null = null;

  constructor(
    readonly id: string,
    readonly uniqueId: string,
    readonly channel: number,
    readonly kind: StreamKind,
    readonly streamType: 'main' | 'sub',
  ) {}

  get viewerCount(): number {
    return this.viewers.size + this.audioSinks.size;
  }

  addAudioSink(sink: FlvSink): void {
    this.audioSinks.add(sink);
  }

  removeAudioSink(sink: FlvSink): void {
    this.audioSinks.delete(sink);
  }

  /** Talk stream: one audio frame from the terminal, decoded to PCM for the listeners. */
  private pushAudio(frame: Jt1078Frame): void {
    this.lastFrameAt = Date.now();
    this.frames++;
    this.bytes += frame.data.length;
    if (this.state === 'starting') this.state = 'streaming';
    this.audioPayload = frame.payloadType;
    const pcm = this.audioDecoder.decode(frame.payloadType, frame.data);
    if (!pcm?.length) return;
    for (const sink of this.audioSinks) {
      if (sink.writableLength > VIEWER_MAX_BACKLOG) {
        this.audioSinks.delete(sink);
        sink.destroy();
        continue;
      }
      sink.write(pcm);
    }
  }

  /** Frames of the latest GOP held for late joiners (tests / status). */
  get cachedFrames(): number {
    return this.gop.length;
  }

  addViewer(sink: FlvSink): void {
    const v: Viewer = { sink, started: false, base: 0, last: 0 };
    this.viewers.add(v);
    if (this.seqHeader && this.gop.length && this.gop[0].keyframe) {
      this.start(v, this.gop[0].timestamp);
      for (const au of this.gop) this.writeUnit(v, au);
    }
  }

  /** Starts HLS (seeded with the cached GOP, so the first segment comes quickly). */
  enableHls(): HlsSegmenter {
    if (!this.hls) {
      this.hls = new HlsSegmenter();
      if (this.seqHeader && this.gop.length && this.gop[0].keyframe) for (const au of this.gop) this.hls.push(au, this.avc.sps, this.avc.pps);
    }
    this.hls.lastRequestAt = Date.now();
    return this.hls;
  }

  removeViewer(sink: FlvSink): void {
    for (const v of this.viewers) if (v.sink === sink) this.viewers.delete(v);
  }

  /** Feeds one reassembled 1078 frame. Audio and transparent data are ignored (video-only FLV). */
  push(frame: Jt1078Frame): void {
    if (this.state === 'closed') return;
    if (this.kind === 'talk') {
      if (frame.kind === 'audio') this.pushAudio(frame);
      return;
    }
    if (frame.kind !== 'video') return;
    this.lastFrameAt = Date.now();
    this.frames++;
    this.bytes += frame.data.length;
    if (this.state === 'starting') this.state = 'streaming';
    if (frame.payloadType === Jt1078PayloadType.H265) {
      if (this.codec !== 'h265') {
        this.codec = 'h265';
        this.onUnsupported?.();
      }
      return;
    }
    const au = this.avc.push(frame.data, frame.timestamp);
    if (!au) return;
    if (this.codec === 'unknown') this.codec = 'h264';
    if (au.keyframe && (this.avc.configChanged || !this.seqHeader)) {
      const header = this.avc.sequenceHeader();
      if (header) {
        const changed = !!this.seqHeader;
        this.seqHeader = header;
        // Resolution change mid-stream: started viewers need the new decoder configuration first.
        if (changed) for (const v of this.viewers) if (v.started) this.send(v, flvTag(FlvTagType.VIDEO, this.ts(v, au.timestamp), header));
      }
    }
    if (au.keyframe) {
      this.gop = [au];
      this.gopBytes = au.nals.reduce((s, n) => s + n.length, 0);
    } else if (this.gop.length) {
      const size = au.nals.reduce((s, n) => s + n.length, 0);
      if (this.gop.length < GOP_MAX_FRAMES && this.gopBytes + size <= GOP_MAX_BYTES) {
        this.gop.push(au);
        this.gopBytes += size;
      } else {
        // Over budget: stop caching until the next keyframe (late joiners wait for it).
        this.gop = [];
        this.gopBytes = 0;
      }
    }
    this.hls?.push(au, this.avc.sps, this.avc.pps);
    for (const v of this.viewers) {
      if (!v.started) {
        if (!au.keyframe || !this.seqHeader) continue;
        this.start(v, au.timestamp);
      }
      this.writeUnit(v, au);
    }
  }

  /** Ends every viewer response and drops the cache. */
  close(): void {
    this.state = 'closed';
    this.endViewers();
  }

  /** Ends every viewer response (the stream stays registered, e.g. so its status shows an unsupported codec). */
  endViewers(): void {
    for (const v of this.viewers) {
      try {
        v.sink.end();
      } catch {
        // already gone
      }
    }
    this.viewers.clear();
    this.hls = null;
    for (const sink of this.audioSinks) {
      try {
        sink.end();
      } catch {
        // already gone
      }
    }
    this.audioSinks.clear();
    this.gop = [];
  }

  private start(v: Viewer, timestamp: number): void {
    v.started = true;
    v.base = timestamp;
    v.last = 0;
    this.send(v, Buffer.concat([flvHeader(true, false), flvTag(FlvTagType.VIDEO, 0, this.seqHeader!)]));
  }

  private writeUnit(v: Viewer, au: AvcAccessUnit): void {
    this.send(v, flvTag(FlvTagType.VIDEO, this.ts(v, au.timestamp), avcNaluBody(au.nals, au.keyframe)));
  }

  /** Viewer-relative, monotonic timestamp (devices reset or jitter their clock). */
  private ts(v: Viewer, timestamp: number): number {
    let t = timestamp - v.base;
    if (t < v.last || t - v.last > 10_000) {
      // Clock jump: re-base so playback continues smoothly.
      v.base = timestamp - v.last - 40;
      t = v.last + 40;
    }
    v.last = t;
    return t;
  }

  private send(v: Viewer, chunk: Buffer): void {
    if (v.sink.writableLength > VIEWER_MAX_BACKLOG) {
      this.viewers.delete(v);
      v.sink.destroy();
      return;
    }
    v.sink.write(chunk);
  }
}
