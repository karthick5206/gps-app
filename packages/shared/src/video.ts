/** Dashcam video (JT/T 1078): live and recorded streams served as HTTP-FLV through the API. */

export type VideoStreamType = 'main' | 'sub';
export type VideoCodec = 'unknown' | 'h264' | 'h265';
export type VideoSessionKind = 'live' | 'playback';
export type VideoSessionState = 'starting' | 'streaming' | 'closed';

/** Error codes in 4xx bodies (`code`), so clients can show a specific message. */
export const VIDEO_ERROR_CODES = ['DEVICE_OFFLINE', 'NOT_DASHCAM', 'STREAM_LIMIT', 'CODEC_UNSUPPORTED', 'DEVICE_REFUSED', 'DEVICE_TIMEOUT', 'VIDEO_DISABLED'] as const;
export type VideoErrorCode = (typeof VIDEO_ERROR_CODES)[number];

/** Default channel count when the device has not reported its AV attributes (0x1003). */
export const VIDEO_DEFAULT_CHANNELS = 4;
/** Recordings around an ADAS / DMS alert: ± this many minutes. */
export const VIDEO_ALERT_WINDOW_MIN = 2;

/** `hls` for iPhones (AVPlayer cannot play HTTP-FLV); JT/T 1078 dashcams only, RTMP cameras are HLS already. */
export type VideoFormat = 'flv' | 'hls';

export interface StartLiveVideoRequest {
  channel: number;
  stream?: VideoStreamType;
  format?: VideoFormat;
}

/** Cab audio: listen = hear the cab (JT/T 1078 data type 3); talk = two-way intercom (data type 2). */
export type VideoTalkMode = 'listen' | 'talk';
/** Logical channel most dashcams use for the driver audio / intercom. */
export const VIDEO_TALK_DEFAULT_CHANNEL = 1;
/** Highest logical channel accepted for audio (JT/T 1076 table 2 puts audio-only channels up to 36). */
export const VIDEO_TALK_MAX_CHANNEL = 36;

export interface StartTalkRequest {
  mode: VideoTalkMode;
  channel?: number;
}

export interface VideoTalkDto {
  sessionId: string;
  mode: VideoTalkMode;
  channel: number;
  /** Cab audio: raw PCM16 little-endian, 8 kHz mono (`/api/video/audio/<id>.pcm?token=…`). */
  listenUrl: string;
  /** Talk only: POST JSON `{ pcm: base64 PCM16 LE 8 kHz mono }` here (`/api/video/talk/<id>?token=…`). */
  sendUrl: string | null;
  expiresAt: string;
}

export interface StartPlaybackRequest {
  channel: number;
  /** ISO instants. */
  start: string;
  end: string;
  format?: VideoFormat;
}

export interface VideoSessionDto {
  sessionId: string;
  kind: VideoSessionKind;
  channel: number;
  /** Relative HTTP-FLV URL with a short-lived token (`/api/video/streams/<id>.flv?token=…`). */
  url: string;
  codec: VideoCodec;
  /** When the token in `url` stops being accepted for new connections (the stream itself keeps playing). */
  expiresAt: string;
  /** True when this joined a live stream someone else had already started. */
  joined: boolean;
  /** `jt1078` (JT/T 808 dashcam via the gateway) or `rtmp` (camera pushes RTMP, e.g. Jimi JC261). */
  transport?: 'jt1078' | 'rtmp';
  /** RTMP cameras stream for a fixed time: when it stops unless extended (`POST /video/:objectId/extend`). */
  streamEndsAt?: string | null;
  /** Recorded playback from an SD card (RTMP cameras): wall-clock time of the first frame, to map player time to the
   * timeline. */
  startsAt?: string | null;
}

/** `POST /video/:objectId/capture`: ask the dashcam for a photo or a short clip of one camera. */
export interface VideoCaptureRequest {
  channel: number;
  kind: 'photo' | 'video';
  /** Clip length, 3–10 s (RTMP / Jimi cameras). */
  seconds?: number;
}

/** `POST /video/:objectId/recordings/download` (Jimi): the camera uploads that SD-card minute (`HVIDEO`); it appears in
 * Video evidence as a manual capture (`VideoCaptureDto.eventId`). */
export interface VideoDownloadRequest {
  /** SD-card files (one minute each), oldest first; at most VIDEO_DOWNLOAD_MAX_FILES. */
  fileNames: string[];
}

export const VIDEO_DOWNLOAD_MAX_FILES = 15;

export interface VideoDownloadDto {
  /** One Video evidence entry (manual capture) per minute the camera accepted. */
  eventIds: string[];
  /** Why the rest were not requested (the camera's reply), or null when all were. */
  stoppedBecause: string | null;
}

export interface VideoCaptureDto {
  /** Driver event (type MANUAL_CAPTURE) the photo / clip will be attached to (Video evidence). */
  eventId: string;
}

export interface VideoExtendDto {
  streamEndsAt: string;
}

export interface VideoSessionStatusDto {
  sessionId: string;
  state: VideoSessionState;
  codec: VideoCodec;
  viewers: number;
  frames: number;
}

export interface VideoChannelsDto {
  channels: number[];
  /** `device` = reported by the dashcam (0x1003); `default` = assumed. */
  source: 'device' | 'default';
}

export interface VideoRecordingDto {
  channel: number;
  start: string | null;
  end: string | null;
  /** 64-bit alarm flags (hex); non-zero for event recordings. */
  alarmFlags: string;
  /** 0 audio+video, 1 audio, 2 video. */
  avType: number;
  /** 1 main, 2 sub. */
  streamType: number;
  /** 1 main storage, 2 disaster backup. */
  storageType: number;
  sizeBytes: number;
  /** SD-card file name (Jimi cameras), e.g. `2026_11_24_10_00_00_01.mp4`. */
  fileName?: string;
}
