import { randomUUID } from 'node:crypto';
import { DRIVER_MEDIA_MAX_PHOTO_BYTES, NormalizedPosition } from '@veetracer/shared';
import { compact, gsmFromCsq, round } from '../attributes';
import { BaseSession, DecodeContext, DecodedMedia, DecodeResult, emptyResult, ProtocolDecoder, SplitResult } from '../protocol';
import {
  decodeMessage,
  encodeMessage,
  Jt808DecodeError,
  Jt808Header,
  Jt808Location,
  Jt808Message,
  Jt808Msg,
  JT808_MAX_FRAME_BYTES,
  parseBatch,
  DEFAULT_PARAMETER_QUERY,
  encodeParameterQuery,
  parseDriverId,
  parseParameters,
  parseTerminalAttributes,
  parseLocation,
  parseTerminalResponse,
  platformResponse,
  registerResponse,
  split808, cardExtras, timeResponse } from './codec';
import { AvMsg, parseAvAttributes, parseResourceList } from './av';
import { encodeAlarmAttachRequest, encodeMediaUploadResponse, MEDIA_FORMAT_MIME, MediaMsg, MediaType, parseMediaEvent, parseMediaUpload, parseShootResponse } from './media';

export const JT808_PROTOCOL = 'jt808';

/** Device clock candidates, minutes east of UTC: China (spec default), India, UTC. */
const CLOCK_ZONES = [480, 330, 0];
/** A real-time fix within this window of server time decides the device clock zone. */
const CLOCK_DECISION_WINDOW_MS = 20 * 60_000;
/** Points of a normal batch (0x0704 type 0) older than this are stored history: no alarms from them. */
const LIVE_BATCH_MAX_AGE_MS = 10 * 60_000;

/** Alarm DWORD bits (JT/T 808 table 24) → normalised alarm names; earlier entries win when several bits rise at once. */
const ALARM_BITS: [bit: number, name: string][] = [
  [0, 'sos'],
  [29, 'crash'],
  [30, 'rollover'],
  [8, 'powerCut'],
  [26, 'tamper'], // vehicle stolen (anti-theft)
  [28, 'towing'], // illegal displacement
  [27, 'illegalIgnition'],
  [31, 'illegalDoorOpen'],
  [1, 'overspeed'],
  [2, 'fatigue'],
  [7, 'powerLow'], // main power under-voltage (vehicle battery, not the tracker's)
  [5, 'gpsAntennaCut'],
  [6, 'gpsAntennaShort'],
  [4, 'gnssFault'],
  [11, 'cameraFault'],
];

/**
 * Alarm bits that are known but deliberately not alerted: pre-warnings and display / IC-card / TTS module faults (3, 9,
 * 10, 12–14), platform-configured area / route / driving-time rules VeeTrax doesn't push to terminals (18–23), VSS
 * fault and abnormal fuel (24–25; fuel drain is detected from the fuel level). Any other bit (the reserved 15–17,
 * which vendors use for their own alarms) is reported as alarm_bit<n> so it is noticed, not dropped.
 */
const IGNORED_ALARM_BITS = [3, 9, 10, 12, 13, 14, 18, 19, 20, 21, 22, 23, 24, 25];
const KNOWN_ALARM_MASK = [...ALARM_BITS.map(([b]) => b), ...IGNORED_ALARM_BITS].reduce((m, b) => (m | (1 << b)) >>> 0, 0);

/** Video alarm TLV 0x14 bits (JT/T 1078 table 14). */
const VIDEO_ALARM_BITS: [number, string][] = [
  [0, 'videoSignalLost'],
  [1, 'videoSignalBlocked'],
  [2, 'storageFault'],
  [5, 'abnormalDriving'],
];

const ADAS_TYPES: Record<number, string> = {
  1: 'fcw', // forward collision
  2: 'ldw', // lane departure
  3: 'hmw', // headway (too close)
  4: 'pcw', // pedestrian collision
  5: 'laneChange',
  6: 'roadSignOverspeed',
  7: 'obstacle',
  // Not warnings: a road sign was read / the camera captured on its own. Named so they never raise 'Other'.
  16: 'roadSign',
  17: 'autoCapture',
};
const DMS_TYPES: Record<number, string> = {
  1: 'fatigue',
  2: 'phone',
  3: 'smoking',
  4: 'distraction',
  // 5 = 'driver abnormal' in both the Shanghai and Shaanxi standards: the camera can't find a normal face in the seat
  // (no driver, face turned away or tilted back, glare). Not only 'seat empty'.
  5: 'driverAbsent',
  // 8 = no seat belt: a JT808 dashcam (14800018486, 2026-12-19) sent type 8 while the driver had no belt on, and its
  // own photos are stamped BELT. Earlier this was guessed as 'camera blocked'.
  8: 'seatbelt',
  16: 'autoCapture',
  17: 'driverChange',
  // 22 = phone call: the same dashcam (14800018486, 2026-12-20 18:06 UTC, 32 km/h) sent type 22 while the driver
  // held a phone to his ear; its own photos of that alarm show the call. Until then it came as 'Other (code 22)'.
  22: 'phone',
  // Shanghai standard (DashcamProtocol/README.md): 10 no seat belt, 11 hands off the wheel, 42 driver camera covered,
  // 43 infrared-blocking sunglasses. 6 and 7 are the maker's own there (Shaanxi: 6 identity mismatch, 7 seat belt), so
  // they stay 'other' until the maker's list says what this camera means by them.
  10: 'seatbelt',
  11: 'handsOff',
  42: 'cameraBlocked',
  43: 'irSunglasses',
};
/** Channel numbers (1-based) of the set bits, e.g. 0b101 → '1,3'; null when none. */
const channels = (flags: number, count = 32): string | null =>
  Array.from({ length: count }, (_, i) => i).filter((i) => bit(flags, i)).map((i) => i + 1).join(',') || null;
/** JT/T 1078 0x18 abnormal driving bits → the DMS names, for cameras without the Su-standard 0x65 block. */
const ABNORMAL_DRIVING: [number, string][] = [[0, 'fatigue'], [1, 'phone'], [2, 'smoking']];
/** A 0x0900 voltage reading is used on points within this long of it. */
const VOLTAGE_FRESH_MS = 2 * 60_000;
const BSD_TYPES: Record<number, string> = { 1: 'rear', 2: 'leftRear', 3: 'rightRear' };
/** 0x70 aggressive driving → the harsh-driving alarm names the processor already alerts on (others: no alarm). */
const HARSH_TYPES: Record<number, string> = { 1: 'harshAcceleration', 2: 'harshBraking', 3: 'harshCornering' };

export interface Jt808Session extends BaseSession {
  /** Platform → terminal serial (replies and commands). */
  serial: number;
  /** Minutes east of UTC for the device clock; null until decided. */
  clockZone: number | null;
  /** Last alarm DWORD, so a persistent alarm bit is reported once when it rises. */
  alarmFlags: number;
  /** Device clock (ms) of the point alarmFlags came from: an older batch point must not reset it. */
  alarmFlagsAt?: number;
  /** Gateway ref of the latest 0x8107 query (its 0x0107 answer carries no reply serial). */
  attributesRef?: number | null;
  /** Platform serial of a command → gateway ref, matched by the 0x0001 reply. */
  commandRefs: Map<number, number>;
  /** Header of the latest frame, echoed in commands (2013 vs 2019 format, BCD terminal id). */
  header: Pick<Jt808Header, 'terminalBcd' | 'version2019' | 'protocolVersion'> | null;
  /** Sub-packaged message parts by `msgId:firstSerial`. */
  parts: Map<string, { total: number; got: Map<number, Buffer>; header: Jt808Header; bytes: number; at: number }>;
  /** Gateway ref of the latest 0x9003 query (its 0x1003 answer carries no reply serial). */
  avAttributesRef: number | null;
  /** Snapshots the platform asked for (0x8801), matched to 0x0801 uploads by multimedia id or channel. */
  snapshots: PendingSnapshot[];
  /** 4G ID cards: battery % from the heartbeat body (byte 0), used when a location carries no 0x62. */
  batteryLevel?: number | null;
  iccid?: string | null;
  /** Driver logged in on the camera (0x0702 card / face-ID): put on every point so the driver is set on the vehicle. */
  driverCard?: { id: string; name: string | null } | null;
  /** Card event to report once on the next point: rfid (login), driverCardLogout, driverCardIllegal. */
  driverEvent?: string | null;
  /** Vehicle supply voltage from the camera's 0x0900 type A1 message, with the time it came. */
  extVoltage?: { v: number; at: number } | null;
}

export interface PendingSnapshot {
  eventId: string;
  channel: number;
  at: number;
  ids: number[];
}

export interface Jt808DecoderOptions {
  /** Su-standard attachment server the dashcam is told (0x9208) to upload ADAS / DMS alarm photos and clips to. */
  attachServer?: { host: string; port: number } | null;
}

/** Sub-packaged messages: at most this many parts / bytes per message and pending bytes per connection. */
export const JT808_MAX_PACKAGES = 4096;
export const JT808_MAX_REASSEMBLED_BYTES = 2 * 1024 * 1024;
const MAX_PENDING_BYTES_PER_SESSION = 4 * 1024 * 1024;
/** Incomplete sub-packaged messages are dropped after this. */
const PARTS_TTL_MS = 3 * 60_000;
/** A 0x0801 upload without a known multimedia id matches a pending snapshot on the same channel within this window. */
const SNAPSHOT_MATCH_MS = 2 * 60_000;

const bit = (v: number, n: number) => ((v >>> n) & 1) === 1;

/**
 * JT/T 808-2013/2019 terminals (Mettax / Jimi dashcams and MDVRs, many Chinese trackers). Identification is the
 * terminal phone number from the header (leading zeros removed), so register devices with that number.
 */
export class Jt808Decoder implements ProtocolDecoder<Jt808Session> {
  readonly name = JT808_PROTOCOL;
  readonly maxFrameBytes = JT808_MAX_FRAME_BYTES;

  constructor(private readonly options: Jt808DecoderOptions = {}) {}

  createSession(): Jt808Session {
    return { uniqueId: null, serial: 0, clockZone: null, alarmFlags: 0, commandRefs: new Map(), header: null, parts: new Map(), avAttributesRef: null, snapshots: [] };
  }

  split(buf: Buffer): SplitResult {
    return split808(buf, this.maxFrameBytes);
  }

  private nextSerial(session: Jt808Session): number {
    session.serial = (session.serial + 1) & 0xffff;
    return session.serial;
  }

  /**
   * '#8201' → location query, '#8107' → model / firmware, '#8106' → server and reporting settings, '#8105:<cmd>' → terminal control (4 reset, 5 factory reset), '#<msgId>:<hex body>' → raw
   * message; any other text is sent as a 0x8300 text / TTS message.
   */
  encodeCommand(text: string, session: Jt808Session, ref: number): Buffer {
    const header = session.header ?? { terminalBcd: Buffer.alloc(6), version2019: false, protocolVersion: null };
    const serial = this.nextSerial(session);
    session.commandRefs.set(serial, ref);
    if (session.commandRefs.size > 50) session.commandRefs.delete(session.commandRefs.keys().next().value as number);
    const raw = /^#([0-9a-f]{4})(?::(.*))?$/i.exec(text.trim());
    if (raw) {
      const msgId = parseInt(raw[1], 16);
      const arg = raw[2] ?? '';
      if (msgId === AvMsg.QUERY_ATTRIBUTES) session.avAttributesRef = ref;
      if (msgId === 0x8107) session.attributesRef = ref;
      if (msgId === 0x8106 && !arg) return encodeMessage(msgId, header, serial, encodeParameterQuery(DEFAULT_PARAMETER_QUERY));
      const body = msgId === 0x8105 ? Buffer.from([Number(arg || 4) & 0xff]) : Buffer.from(arg.replace(/\s+/g, ''), 'hex');
      return encodeMessage(msgId, header, serial, body);
    }
    // Flags: 0x08 TTS read-out + 0x04 terminal display. 2013 text is GBK; ASCII is a common subset.
    return encodeMessage(Jt808Msg.TEXT, header, serial, Buffer.concat([Buffer.from([0x0c]), Buffer.from(text, 'ascii')]));
  }

  decode(frame: Buffer, session: Jt808Session, ctx: DecodeContext): DecodeResult {
    let message: Jt808Message;
    try {
      message = decodeMessage(frame);
    } catch (error) {
      if (!(error instanceof Jt808DecodeError)) throw error;
      ctx.unparsed(error.message, frame, session.uniqueId);
      return emptyResult();
    }
    const result = emptyResult();
    const h = message.header;
    if (h.encrypted) {
      ctx.unparsed('RSA-encrypted body (not supported)', frame, session.uniqueId);
      return result;
    }
    session.uniqueId = h.terminalId;
    session.header = { terminalBcd: h.terminalBcd, version2019: h.version2019, protocolVersion: h.protocolVersion };

    let body = message.body;
    if (h.subpackage) {
      result.replies.push(platformResponse(h, this.nextSerial(session)));
      const whole = this.reassemble(session, h, body, ctx, result);
      if (!whole) return result;
      body = whole;
    }

    try {
      this.handle(h, body, session, ctx, frame, result);
    } catch (error) {
      if (!(error instanceof Jt808DecodeError)) throw error;
      ctx.unparsed(error.message, frame, session.uniqueId);
      if (!h.subpackage) result.replies.push(platformResponse(h, this.nextSerial(session), 2));
    }
    return result;
  }

  private handle(h: Jt808Header, body: Buffer, session: Jt808Session, ctx: DecodeContext, frame: Buffer, result: DecodeResult): void {
    const ack = (code = 0) => {
      if (!h.subpackage) result.replies.push(platformResponse(h, this.nextSerial(session), code));
    };
    switch (h.msgId) {
      case Jt808Msg.REGISTER:
        // Any terminal may register; the platform only accepts data for devices added in VeeTrax.
        result.replies.push(registerResponse(h, this.nextSerial(session), h.terminalId));
        break;
      case Jt808Msg.LOCATION: {
        const loc = parseLocation(body);
        result.positions.push(this.position(session, loc, false, ctx, frame));
        ack();
        this.requestAttachments(session, h, loc, result);
        break;
      }
      case Jt808Msg.LOCATION_RESPONSE: {
        // Reply to our 0x8201 query: reply serial(2) + location.
        if (body.length < 30) throw new Jt808DecodeError('location response too short');
        const replySerial = body.readUInt16BE(0);
        result.positions.push(this.position(session, parseLocation(body.subarray(2)), false, ctx, frame));
        this.commandReply(session, replySerial, 'Location reported', result);
        ack();
        break;
      }
      case Jt808Msg.BATCH: {
        const batch = parseBatch(body);
        // Type 1 = stored while offline. Type 0 = normal points sent together: these are live and still alert.
        for (const loc of batch.items) {
          const age = ctx.receivedAt.getTime() - this.fixTime(session, loc, batch.history, ctx).getTime();
          const history = batch.history || age > LIVE_BATCH_MAX_AGE_MS;
          result.positions.push(this.position(session, loc, history, ctx, frame));
          if (!history) this.requestAttachments(session, h, loc, result);
        }
        ack();
        break;
      }
      case Jt808Msg.TERMINAL_RESPONSE: {
        const r = parseTerminalResponse(body);
        if (r) {
          const outcome = ['OK', 'Failed', 'Wrong message', 'Not supported'][r.result] ?? `Result ${r.result}`;
          this.commandReply(session, r.serial, `${outcome} (0x${r.msgId.toString(16).padStart(4, '0')})`, result);
        }
        break;
      }
      case Jt808Msg.ATTRIBUTES_RESPONSE: {
        const a = parseTerminalAttributes(body);
        if (!a) ctx.unparsed('terminal attributes in an unknown layout', frame, session.uniqueId);
        else {
          if (a.iccid) session.iccid = a.iccid;
          if (session.attributesRef != null) {
            const text = [['Maker', a.manufacturer], ['Model', a.model], ['ID', a.terminalId], ['Hardware', a.hardware], ['Firmware', a.firmware], ['SIM', a.iccid]]
              .filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(', ');
            (result.commandResponses ??= []).push({ ref: session.attributesRef, text: text || 'No details reported', data: a });
            session.attributesRef = null;
          }
        }
        ack();
        break;
      }
      case Jt808Msg.PARAMS_RESPONSE: {
        const p = parseParameters(body);
        if (!p) throw new Jt808DecodeError('parameter response too short');
        this.commandReply(session, p.serial, p.items.map((i) => `${i.name}: ${i.value}`).join(', ') || 'No settings reported', result, p.items);
        ack();
        break;
      }
      case AvMsg.RESOURCE_LIST: {
        // Answer to 0x9205 (resource query) or 0x9201 (playback request); times are device-local.
        const list = parseResourceList(body, session.clockZone ?? CLOCK_ZONES[0]);
        if (!list) throw new Jt808DecodeError('resource list too short');
        const items = list.items.map((i) => ({ ...i, start: i.start?.toISOString() ?? null, end: i.end?.toISOString() ?? null }));
        this.commandReply(session, list.serial, `${items.length} recording(s)`, result, { total: list.total, items });
        ack();
        break;
      }
      case AvMsg.ATTRIBUTES: {
        const attrs = parseAvAttributes(body);
        if (attrs && session.avAttributesRef !== null) {
          (result.commandResponses ??= []).push({ ref: session.avAttributesRef, text: `${attrs.maxVideoChannels} video channel(s)`, data: attrs });
          session.avAttributesRef = null;
        }
        ack();
        break;
      }
      case MediaMsg.SHOOT_RESPONSE: {
        const r = parseShootResponse(body);
        if (!r) throw new Jt808DecodeError('shoot response too short');
        const text = r.result === 0 ? `OK: ${r.ids.length} photo(s)` : r.result === 2 ? 'Channel not supported' : 'Failed';
        this.commandReply(session, r.serial, text, result, r);
        ack();
        break;
      }
      case MediaMsg.MEDIA_EVENT:
        parseMediaEvent(body);
        ack();
        break;
      case MediaMsg.MEDIA_UPLOAD: {
        const m = parseMediaUpload(body);
        result.replies.push(encodeMessage(MediaMsg.MEDIA_UPLOAD_RESPONSE, h, this.nextSerial(session), encodeMediaUploadResponse(m.mediaId)));
        const media = this.snapshotMedia(session, m, ctx);
        if (media) (result.media ??= []).push(media);
        break;
      }
      case Jt808Msg.TIME_REQUEST:
        // 4G ID cards ask for UTC time (0x0121 → 0x8121).
        result.replies.push(timeResponse(h, this.nextSerial(session), ctx.receivedAt));
        break;
      case Jt808Msg.DRIVER_ID: {
        ack();
        const d = parseDriverId(body, h.version2019);
        if (d.status === 1 && d.result === 0 && (d.certificate || d.idNumber)) {
          session.driverCard = { id: (d.certificate ?? d.idNumber)!, name: d.name };
          session.driverEvent = 'rfid';
        } else if (d.status === 2) {
          session.driverCard = null;
          session.driverEvent = 'driverCardLogout';
        } else session.driverEvent = 'driverCardIllegal';
        break;
      }
      case Jt808Msg.TRANSPARENT: {
        ack();
        // Type A1 (seen on the dashcam 14800018486, every 20 s): last 2 bytes = vehicle supply in 1/100 V
        // (0x0AF8 = 28.08 V on a running 24 V vehicle). Kept only when it looks like a vehicle voltage.
        if (body[0] === 0xa1 && body.length >= 3) {
          const v = body.readUInt16BE(body.length - 2) / 100;
          if (v >= 6 && v <= 40) session.extVoltage = { v, at: ctx.receivedAt.getTime() };
        } else ctx.unparsed(`transparent data type 0x${(body[0] ?? 0).toString(16)}`, frame, session.uniqueId);
        break;
      }
      case Jt808Msg.ICCID:
        ack();
        session.iccid = body.toString('latin1').replace(/[^0-9A-Fa-f]/g, '') || null;
        break;
      case Jt808Msg.AUTH:
      case Jt808Msg.HEARTBEAT:
      case Jt808Msg.LOGOUT:
        // 4G ID cards send battery % (byte 0) and a work mode in the heartbeat body.
        if (h.msgId === Jt808Msg.HEARTBEAT && body.length >= 1 && body[0] <= 100) session.batteryLevel = body[0];
        ack();
        if (h.msgId === Jt808Msg.LOGOUT) result.close = true;
        break;
      default:
        // Unknown uplink: acknowledge so the terminal does not resend it forever.
        ack();
        ctx.unparsed(`unhandled message 0x${h.msgId.toString(16).padStart(4, '0')}`, frame, session.uniqueId);
    }
  }

  /** 0x0801 → stored media (JPEG photos; other types are acknowledged and dropped). */
  private snapshotMedia(session: Jt808Session, m: ReturnType<typeof parseMediaUpload>, ctx: DecodeContext): DecodedMedia | null {
    const now = ctx.receivedAt.getTime();
    session.snapshots = session.snapshots.filter((s) => now - s.at < SNAPSHOT_MATCH_MS);
    const isJpeg = m.data.length > 3 && m.data[0] === 0xff && m.data[1] === 0xd8;
    if (m.type !== MediaType.IMAGE || !isJpeg) {
      ctx.warn(`jt808:media:${session.uniqueId}`, `Device ${session.uniqueId} uploaded multimedia type ${m.type} format ${m.format}; only JPEG photos are kept`);
      return null;
    }
    if (m.data.length > DRIVER_MEDIA_MAX_PHOTO_BYTES) return null;
    let match = session.snapshots.find((s) => s.ids.includes(m.mediaId));
    if (match) {
      match.ids = match.ids.filter((id) => id !== m.mediaId);
      if (!match.ids.length) session.snapshots = session.snapshots.filter((s) => s !== match);
    } else {
      match = session.snapshots.find((s) => s.channel === m.channel && !s.ids.length);
      if (match) session.snapshots = session.snapshots.filter((s) => s !== match);
    }
    // Embedded location time is device-local; trust it only near the receive time.
    const zone = session.clockZone ?? CLOCK_ZONES[0];
    const t = m.location ? m.location.time.getTime() - zone * 60_000 : NaN;
    const capturedAt = Number.isFinite(t) && Math.abs(t - now) < 86_400_000 ? new Date(t) : ctx.receivedAt;
    const valid = m.location && (m.location.lat !== 0 || m.location.lng !== 0);
    return {
      uniqueId: session.uniqueId!,
      source: 'SNAPSHOT',
      kind: 'PHOTO',
      mime: MEDIA_FORMAT_MIME[m.format] === 'image/jpeg' || isJpeg ? 'image/jpeg' : MEDIA_FORMAT_MIME[m.format],
      channel: m.channel,
      capturedAt: capturedAt.toISOString(),
      lat: valid ? m.location!.lat : null,
      lng: valid ? m.location!.lng : null,
      eventId: match?.eventId ?? null,
      ref: String(m.mediaId),
      data: m.data,
    };
  }

  /** ADAS / DMS alarm with attachments: ask the dashcam (0x9208) to upload them to the attachment server. */
  private requestAttachments(session: Jt808Session, h: Jt808Header, loc: Jt808Location, result: DecodeResult): void {
    const server = this.options.attachServer;
    if (!server) return;
    for (const a of [loc.adas, loc.dms, loc.bsd]) {
      if (!a || a.flag === 2 || a.attachments <= 0) continue;
      // The alarm number comes back with the files: A… = road camera (ADAS), D… = driver camera (DMS), B… = blind spot.
      const alarmNumber = (a === loc.adas ? 'A' : a === loc.dms ? 'D' : 'B') + randomUUID().replace(/-/g, '').slice(1);
      const body = encodeAlarmAttachRequest({ host: server.host, tcpPort: server.port, ident: a.ident, alarmNumber });
      result.replies.push(encodeMessage(MediaMsg.ALARM_ATTACH_REQUEST, h, this.nextSerial(session), body));
    }
  }

  private commandReply(session: Jt808Session, serial: number, text: string, result: DecodeResult, data?: unknown): void {
    const ref = session.commandRefs.get(serial);
    if (ref === undefined) return;
    session.commandRefs.delete(serial);
    (result.commandResponses ??= []).push(data === undefined ? { ref, text } : { ref, text, data });
  }

  private reassemble(session: Jt808Session, h: Jt808Header, body: Buffer, ctx: DecodeContext, result: DecodeResult): Buffer | null {
    const total = h.packageTotal ?? 1;
    const index = h.packageIndex ?? 1;
    const now = ctx.receivedAt.getTime();
    if (total < 1 || total > JT808_MAX_PACKAGES || index < 1 || index > total) {
      ctx.warn(`jt808:parts:${session.uniqueId}`, `Device ${session.uniqueId} sent package ${index}/${total}; ignored`);
      return null;
    }
    for (const [k, e] of session.parts) if (now - e.at > PARTS_TTL_MS) session.parts.delete(k);
    // Parts carry consecutive serials, so the first part's serial identifies the message.
    const key = `${h.msgId}:${(h.serial - index + 1) & 0xffff}`;
    const entry = session.parts.get(key) ?? { total, got: new Map<number, Buffer>(), header: h, bytes: 0, at: now };
    if (!entry.got.has(index)) {
      entry.got.set(index, Buffer.from(body));
      entry.bytes += body.length;
    }
    entry.at = now;
    if (entry.bytes > JT808_MAX_REASSEMBLED_BYTES) {
      session.parts.delete(key);
      ctx.warn(`jt808:parts:${session.uniqueId}`, `Device ${session.uniqueId}: message 0x${h.msgId.toString(16)} over ${JT808_MAX_REASSEMBLED_BYTES} bytes; dropped`);
      return null;
    }
    session.parts.set(key, entry);
    let pending = 0;
    for (const e of session.parts.values()) pending += e.bytes;
    while ((session.parts.size > 8 || pending > MAX_PENDING_BYTES_PER_SESSION) && session.parts.size > 1) {
      const oldest = session.parts.keys().next().value as string;
      if (oldest === key) break;
      pending -= session.parts.get(oldest)!.bytes;
      session.parts.delete(oldest);
    }
    if (entry.got.size < entry.total) {
      // Last part arrived but some are missing: ask for the missing ones (0x8800 retransmit list) for multimedia.
      if (index === total && h.msgId === MediaMsg.MEDIA_UPLOAD && entry.got.has(1) && entry.got.get(1)!.length >= 4) {
        const missing = Array.from({ length: total }, (_, i) => i + 1).filter((i) => !entry.got.has(i));
        result.replies.push(encodeMessage(MediaMsg.MEDIA_UPLOAD_RESPONSE, h, this.nextSerial(session), encodeMediaUploadResponse(entry.got.get(1)!.readUInt32BE(0), missing)));
      }
      return null;
    }
    session.parts.delete(key);
    return Buffer.concat([...entry.got.entries()].sort((a, b) => a[0] - b[0]).map(([, b]) => b));
  }

  /**
   * Device time → UTC. The spec says GMT+8 but terminals sold in India are often set to IST or UTC: the first real-time
   * fix near server time picks the zone, once per connection; until then GMT+8 is assumed unless it lands in the future.
   */
  private fixTime(session: Jt808Session, loc: Jt808Location, history: boolean, ctx: DecodeContext): Date {
    const raw = loc.time.getTime();
    const at = (zone: number) => new Date(raw - zone * 60_000);
    if (session.clockZone !== null) return at(session.clockZone);
    const now = ctx.receivedAt.getTime();
    if (!history && bit(loc.status, 1)) {
      const best = CLOCK_ZONES.map((z) => ({ z, d: Math.abs(raw - z * 60_000 - now) })).sort((a, b) => a.d - b.d)[0];
      if (best.d <= CLOCK_DECISION_WINDOW_MS) {
        session.clockZone = best.z;
        ctx.warn(`jt808:clock:${session.uniqueId}`, `Device ${session.uniqueId} clock is UTC${best.z >= 0 ? '+' : ''}${best.z} min`);
        return at(best.z);
      }
    }
    for (const z of CLOCK_ZONES) if (raw - z * 60_000 <= now + 5 * 60_000) return at(z);
    return at(0);
  }

  private position(session: Jt808Session, loc: Jt808Location, history: boolean, ctx: DecodeContext, frame: Buffer): NormalizedPosition {
    // Alarms: report a bit once when it rises (terminals keep it set until the condition clears / is confirmed).
    const risen = (loc.alarmFlags & ~session.alarmFlags) >>> 0;
    if (!history && loc.time.getTime() >= (session.alarmFlagsAt ?? 0)) {
      session.alarmFlags = loc.alarmFlags;
      session.alarmFlagsAt = loc.time.getTime();
    }
    const unknownBit = Array.from({ length: 32 }, (_, b) => b).find((b) => bit((risen & ~KNOWN_ALARM_MASK) >>> 0, b));
    const alarm = history ? null : (ALARM_BITS.find(([b]) => bit(risen, b))?.[1] ?? (unknownBit !== undefined ? `alarm_bit${unknownBit}` : null));

    const videoAlarm = loc.extras.get(0x14);
    const videoFlags = videoAlarm && videoAlarm.length >= 4 ? videoAlarm.readUInt32BE(0) : 0;
    // ADAS / DMS: flag 1 = event started, 0 = instantaneous; 2 (ended) is not a new event.
    const adas = loc.adas && loc.adas.flag !== 2 ? (ADAS_TYPES[loc.adas.type] ?? `adas_${loc.adas.type}`) : null;
    const abnormal = loc.extras.get(0x18);
    const abnormalFlags = abnormal && abnormal.length >= 2 ? abnormal.readUInt16BE(0) : 0;
    const dms = loc.dms && loc.dms.flag !== 2 ? (DMS_TYPES[loc.dms.type] ?? `dms_${loc.dms.type}`) : (ABNORMAL_DRIVING.find(([b]) => bit(abnormalFlags, b))?.[1] ?? null);
    // Per-channel video faults (0x15 signal lost, 0x16 covered: bit n = channel n+1) and storage faults (0x17: bits
    // 0–11 main disks, 12–15 backup disks).
    const dword = (id: number) => { const v = loc.extras.get(id); return v && v.length >= 4 ? v.readUInt32BE(0) : 0; };
    const storage = loc.extras.get(0x17);
    const storageFlags = storage && storage.length >= 2 ? storage.readUInt16BE(0) : 0;
    const login = session.driverCard;
    const driverEvent = history ? null : (session.driverEvent ?? null);
    if (!history) session.driverEvent = null;
    const volt = session.extVoltage && ctx.receivedAt.getTime() - session.extVoltage.at <= VOLTAGE_FRESH_MS ? session.extVoltage.v : null;
    const bsd = loc.bsd && loc.bsd.flag !== 2 ? (BSD_TYPES[loc.bsd.type] ?? `bsd_${loc.bsd.type}`) : null;
    const harsh = loc.harsh && loc.harsh.flag !== 2 && !history ? (HARSH_TYPES[loc.harsh.type] ?? null) : null;
    // 4G ID cards: battery (0x62 or the last heartbeat), temperature (2-byte 0x64), low battery (0x57).
    const card = cardExtras(loc.extras);

    return {
      protocol: JT808_PROTOCOL,
      uniqueId: session.uniqueId!,
      fixTime: this.fixTime(session, loc, history, ctx).toISOString(),
      receivedAt: ctx.receivedAt.toISOString(),
      lat: loc.lat,
      lng: loc.lng,
      speedKph: round(loc.speedKph, 1),
      course: loc.course,
      altitude: loc.altitude,
      satellites: loc.satellites,
      valid: bit(loc.status, 1),
      ignition: bit(loc.status, 0),
      attributes: compact({
        alarm: alarm ?? harsh ?? (card.lowBattery && !history ? 'lowBattery' : null),
        batteryLevel: card.batteryLevel ?? session.batteryLevel ?? null,
        temp1: card.temperature,
        iccid: session.iccid ?? null,
        gsmSignal: loc.gsmCsq === null ? null : gsmFromCsq(loc.gsmCsq),
        odometerM: loc.mileageKm === null ? null : Math.round(loc.mileageKm * 1000),
        fuelLevelL: loc.fuelL,
        oilCut: bit(loc.status, 10) ? true : null,
        doorLocked: bit(loc.status, 12) ? true : null,
        videoAlarm: VIDEO_ALARM_BITS.filter(([b]) => bit(videoFlags, b)).map(([, n]) => n).join(',') || null,
        adas,
        adasLevel: adas ? loc.adas!.level : null,
        // The camera repeats one alarm on every point until it ends: the id lets the processor alert once per alarm.
        adasId: adas ? loc.adas!.alarmId : null,
        dms,
        dmsLevel: dms ? (loc.dms?.level ?? null) : null,
        dmsId: dms ? (loc.dms?.alarmId ?? null) : null,
        bsd,
        bsdId: bsd ? loc.bsd!.alarmId : null,
        seatbelt: dms === 'seatbelt' ? false : null,
        videoLostCh: channels(dword(0x15)),
        videoBlockedCh: channels(dword(0x16)),
        storageFaultDisk: channels(storageFlags, 16),
        // Camera driver login: driverId is matched to a driver's RFID / card field (DriverIdentification).
        driverId: login?.id ?? null,
        driverCardName: login?.name ?? null,
        extVoltage: volt,
        event: adas ?? dms ?? driverEvent,
        ...(history ? { reupload: true } : {}),
      }),
      raw: frame.toString('hex'),
    };
  }
}
