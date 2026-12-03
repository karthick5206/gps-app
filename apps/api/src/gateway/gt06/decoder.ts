import { NormalizedPosition } from '@veetracer/shared';
import { compact, round } from '../attributes';
import { BaseSession, DecodeContext, DecodeResult, emptyResult, ProtocolDecoder, SplitResult } from '../protocol';
import {
  batteryFromVoltageLevel,
  decodeFrames,
  decodeMessage,
  encodeAck,
  encodeCommand,
  encodeTimeResponse,
  Gt06DecodeError,
  Gt06Fix,
  Gt06Lbs,
  Gt06Message,
  GT06_ALARMS,
  GT06_MAX_FRAME_BYTES,
  Gt06TerminalStatus,
  requiresAck,
  timeZoneMinutes,
} from './codec';

export const GT06_PROTOCOL = 'gt06';

/** A real-time fix within this window of server time decides whether the device clock is UTC or local. */
const CLOCK_DECISION_WINDOW_MS = 30 * 60_000;
/** Before a decision, a device time this far ahead of server time means the clock is local (east of UTC). */
const CLOCK_FUTURE_EVIDENCE_MS = 10 * 60_000;
/** 0x94/0x05 door / input flags are merged into positions for this long after they arrived. */
const INPUTS_FRESH_MS = 15 * 60_000;

/** Latest terminal status seen on a connection (heartbeats, alarms, 0x94 info) used to enrich positions. */
export interface Gt06Status {
  ignition: boolean | null;
  charging: boolean | null;
  oilCut: boolean | null;
  batteryLevel: number | null;
  gsmSignal: number | null;
  extVoltage: number | null;
}

export interface Gt06Session extends BaseSession {
  /** Device time zone from the login packet, minutes east of UTC. */
  timeZoneMinutes: number | null;
  /** 'local' = device clock is in `timeZoneMinutes`, 'utc' = clock is UTC despite a reported zone, null = undecided. */
  clock: 'local' | 'utc' | null;
  typeId: number | null;
  status: Gt06Status;
  iccid: string | null;
  /** Serial number for frames the server initiates (commands). */
  serverSerial: number;
  /** Latest OBD / fuel sensor readings (0x8C, 0x94/0x0D), merged into every following position. */
  sensors: Record<string, number>;
  /** Latest 0x94 / 0x05 door / input flags and when they arrived (ms); merged into positions while fresh. */
  inputs?: { door: boolean; in1: boolean; in2: boolean } | null;
  inputsAt?: number;
  /** Jimi dashcam firmware version / UUID (0x94 sub-types 0x08 / 0x07). */
  firmware?: string | null;
  /** Relay (fuel / engine cut) state last written to a position: `false` is written once per change, `true` always. */
  oilCutWritten?: boolean;
  /** Last fix coordinates, for event positions from packets without GPS (RFID card, OBD). */
  lastFix: { lat: number; lng: number; course: number } | null;
}

export const alarmName = (code: number): string => GT06_ALARMS[code] ?? `alarm_${code}`;

/**
 * Jimi dashcam (JC400 / JC261) 0x95 alarm type → attributes. Names match the JT/T 808 decoder (alarm / adas / dms /
 * event) so the same alert rules apply. Per the JC400 / JC261 protocol V1.2.8 (5.4).
 */
export const DVR_ALARMS: Record<number, Record<string, unknown>> = {
  0x01: { alarm: 'sos' },
  0x80: { alarm: 'vibration' },
  0x87: { alarm: 'overspeed' },
  0x88: { alarm: 'powerCut' },
  0x90: { alarm: 'harshAcceleration' },
  0x91: { alarm: 'harshBraking' },
  0x92: { alarm: 'harshCornering' },
  0x93: { alarm: 'crash' },
  0x47: { alarm: 'fatigue' }, // continuous driving time exceeded
  0x0e: { alarm: 'powerLow' }, // vehicle battery low
  0x86: { videoAlarm: 'storageFault', event: 'sdCardError' },
  0xa4: { event: 'sdCardFull' },
  0x70: { event: 'sdCardMount' },
  0x69: { event: 'fileUpload' },
  0x8a: { oilCut: false, event: 'relayRestored' },
  0x8b: { oilCut: true, event: 'relayCut' },
  0x53: { event: 'fuelTheft' },
  0x73: { event: 'fuelSensorTimeout' },
  0x76: { event: 'temperatureSensorTimeout' },
  0xa5: { event: 'rfid' },
  0xa6: { seatbelt: true, event: 'seatbeltOn' },
  0xa7: { seatbelt: false, dms: 'seatbelt', event: 'seatbeltOff' },
  0x50: { door: false, event: 'io' },
  0x51: { door: true, event: 'io' },
  // DMS (driver camera)
  0x8c: { dms: 'fatigue', event: 'fatigue' }, // eyes closed
  0xa0: { dms: 'yawn', event: 'yawn' },
  0x8f: { dms: 'distraction', event: 'distraction' },
  0xa3: { dms: 'lookDown', event: 'lookDown' },
  0x9a: { dms: 'smoking', event: 'smoking' },
  0x97: { dms: 'phone', event: 'phone' },
  0x94: { dms: 'driverAbsent', event: 'driverAbsent' },
  0xa1: { dms: 'cameraBlocked', event: 'cameraBlocked' },
  0xa2: { dms: 'calibrationFail', event: 'calibrationFail' },
  // ADAS (road camera)
  0xcc: { adas: 'fcw', event: 'fcw' },
  0xcd: { adas: 'ldw', event: 'ldw' },
  0xce: { adas: 'hmw', event: 'hmw' },
};

/** Attributes for a 0x95 alarm (unknown types → `alarm_<code>`), with the clip names the camera uploads. */
export function dvrAlarmAttributes(alarm: number, alarmValue: number, files: string[]): Record<string, unknown> {
  const mapped = DVR_ALARMS[alarm] ?? { alarm: `alarm_${alarm}` };
  return {
    ...mapped,
    dvrAlarm: `0x${alarm.toString(16).padStart(2, '0')}`,
    ...(alarm === 0x87 && alarmValue > 0 ? { overspeedKph: alarmValue } : {}),
    ...(files.length ? { mediaFiles: files.join(',') } : {}),
  };
}

function mergeStatus(prev: Gt06Status, s: Gt06TerminalStatus): Gt06Status {
  return {
    ...prev,
    ignition: s.ignition,
    charging: s.charging,
    oilCut: s.oilCut,
    batteryLevel: s.voltageLevel === null ? prev.batteryLevel : batteryFromVoltageLevel(s.voltageLevel),
    gsmSignal: s.gsmSignal,
  };
}

/** Concox / Jimi GT06 family (GT06N, GT800, V5, VL149 and other Concox/Jimi trackers) on one TCP port. */
export class Gt06Decoder implements ProtocolDecoder<Gt06Session> {
  readonly name = GT06_PROTOCOL;
  readonly maxFrameBytes = GT06_MAX_FRAME_BYTES;

  createSession(): Gt06Session {
    return {
      uniqueId: null,
      timeZoneMinutes: null,
      clock: null,
      typeId: null,
      status: { ignition: null, charging: null, oilCut: null, batteryLevel: null, gsmSignal: null, extVoltage: null },
      iccid: null,
      serverSerial: 0,
      sensors: {},
      lastFix: null,
    };
  }

  encodeCommand(text: string, session: Gt06Session, ref: number): Buffer {
    session.serverSerial = (session.serverSerial + 1) & 0xffff;
    return encodeCommand(text, ref, session.serverSerial);
  }

  split(buf: Buffer): SplitResult {
    return decodeFrames(buf, this.maxFrameBytes);
  }

  decode(frame: Buffer, session: Gt06Session, ctx: DecodeContext): DecodeResult {
    let message: Gt06Message;
    try {
      message = decodeMessage(frame);
    } catch (error) {
      if (!(error instanceof Gt06DecodeError)) throw error;
      ctx.unparsed(error.message, frame, session.uniqueId);
      return emptyResult();
    }
    const result = emptyResult();
    if (requiresAck(message)) result.replies.push(encodeAck(message.protocol, message.serial));

    switch (message.type) {
      case 'login':
        session.uniqueId = message.imei;
        session.typeId = message.typeId;
        session.timeZoneMinutes = timeZoneMinutes(message.timezone);
        session.clock = session.timeZoneMinutes ? null : 'utc';
        break;
      case 'heartbeat':
        session.status = mergeStatus(session.status, message.status);
        if (message.extVoltage !== undefined) session.status.extVoltage = message.extVoltage;
        break;
      case 'timeRequest':
        result.replies.push(encodeTimeResponse(message.serial, ctx.receivedAt));
        break;
      case 'info':
        if (!message.known) {
          ctx.unparsed(`unknown 0x94 sub-type 0x${message.infoType.toString(16).padStart(2, '0')}`, frame, session.uniqueId);
          break;
        }
        if (message.extVoltage !== undefined) session.status.extVoltage = message.extVoltage;
        if (message.iccid) {
          // Reported after login: as an event position so the rules can compare it with the last SIM (SIM_CHANGED).
          const changed = message.iccid !== session.iccid;
          session.iccid = message.iccid;
          if (changed && session.uniqueId) result.positions.push(this.eventPosition(session, frame, ctx, { iccid: message.iccid, event: 'sim' }));
        }
        if (message.fuelSensorRaw !== undefined) session.sensors.fuelSensorRaw = message.fuelSensorRaw;
        if (message.fuelSensorTemp !== undefined) session.sensors.fuelSensorTemp = message.fuelSensorTemp;
        if (message.dvrFuel) {
          // Percent → fuelLevelPct; height → raw sensor units (calibrated like an LLS sensor); voltage → analog input.
          const key = message.dvrFuel.unit === 'percent' ? 'fuelLevelPct' : message.dvrFuel.unit === 'voltage' ? 'adc1' : 'fuelSensorRaw';
          session.sensors[key] = message.dvrFuel.value;
        }
        if (message.infoType === 0x08 && message.text) session.firmware = message.text;
        if (message.inputs) {
          const prev = session.inputs;
          const changed = !prev || prev.door !== message.inputs.door || prev.in1 !== message.inputs.in1 || prev.in2 !== message.inputs.in2;
          session.inputs = message.inputs;
          session.inputsAt = ctx.receivedAt.getTime();
          // A door / input change is reported now (event position), not only with the next GPS packet.
          if (changed && session.uniqueId) result.positions.push(this.eventPosition(session, frame, ctx, { event: 'io' }));
        }
        // Card swipe: an event position now, so DriverIdentification (attributes.driverId) assigns the driver.
        if (message.rfid && session.uniqueId) {
          result.positions.push(this.eventPosition(session, frame, ctx, { driverId: message.rfid, rfid: message.rfid, event: 'rfid' }));
        }
        break;
      case 'obd':
        Object.assign(session.sensors, message.values);
        if (message.ignition !== null) session.status.ignition = message.ignition;
        if (session.uniqueId) result.positions.push(this.eventPosition(session, frame, ctx, { ...message.other, event: 'obd' }));
        break;
      case 'commandResponse':
        result.commandResponses = [{ ref: message.serverFlag, text: message.text }];
        break;
      case 'gps': {
        if (!session.uniqueId) break;
        const fixTime = this.fixTime(session, message.fix, message.reupload === true, ctx);
        result.positions.push(
          this.position(session, message.fix, fixTime, message.lbs, message.acc, frame, ctx, {
            ...(message.mileage !== null ? { mileage: message.mileage } : {}),
            ...(message.reupload ? { reupload: true } : {}),
          }),
        );
        break;
      }
      case 'alarm': {
        session.status = mergeStatus(session.status, message.status);
        if (!session.uniqueId) break;
        const fixTime = this.fixTime(session, message.fix, false, ctx);
        result.positions.push(this.position(session, message.fix, fixTime, message.lbs, null, frame, ctx, { alarm: alarmName(message.alarm) }));
        break;
      }
      case 'dvrAlarm': {
        session.status.extVoltage = message.extVoltage;
        if (!session.uniqueId) break;
        const fixTime = this.fixTime(session, message.fix, false, ctx);
        const attrs = dvrAlarmAttributes(message.alarm, message.alarmValue, message.files);
        result.positions.push(this.position(session, message.fix, fixTime, null, null, frame, ctx, attrs));
        break;
      }
      case 'module':
        if (!message.known) {
          ctx.unparsed(`unknown module 0x${message.protocol.toString(16)}/0x${message.moduleType.toString(16).padStart(2, '0')}`, frame, session.uniqueId);
          break;
        }
        if (message.temperature !== undefined) session.sensors.temp1 = message.temperature;
        if (message.card && session.uniqueId) {
          // Card login sets the driver (DriverIdentification); logout / illegal cards are recorded as events only.
          const login = message.card.status === 1;
          const event = login ? 'rfid' : message.card.status === 0 ? 'driverCardLogout' : 'driverCardIllegal';
          result.positions.push(this.eventPosition(session, frame, ctx, { ...(login ? { driverId: message.card.text, rfid: message.card.text } : {}), driverCard: message.card.text, event }));
        }
        break;
      case 'lbsAlarm':
        session.status = mergeStatus(session.status, message.status);
        // No GPS fix (e.g. SOS pressed indoors): the alarm is raised at the last known position.
        if (message.alarm && session.uniqueId) {
          const { mcc, mnc, lac, cellId } = message.lbs;
          result.positions.push(this.eventPosition(session, frame, ctx, { alarm: alarmName(message.alarm), mcc, mnc, lac, cellId, noGpsFix: true }));
        }
        break;
      case 'lbs':
        break;
      case 'unknown':
        ctx.unparsed(`unknown protocol 0x${message.protocol.toString(16).padStart(2, '0')}`, frame, session.uniqueId);
        break;
    }
    return result;
  }

  /**
   * Device clock → UTC. Concox devices report their configured zone in the login packet; some stamp fixes in that zone
   * (as Traccar assumes) but others stamp UTC regardless (seen on a customer unit reporting +05:30). The first
   * real-time fix close to server time decides which, once per connection. Until then a time clearly in the future
   * proves a local clock; otherwise the time is taken as UTC.
   */
  private fixTime(session: Gt06Session, fix: Gt06Fix, reupload: boolean, ctx: DecodeContext): Date {
    const raw = fix.time.getTime();
    const offset = (session.timeZoneMinutes ?? 0) * 60_000;
    if (!offset || session.clock === 'utc') return fix.time;
    if (session.clock === 'local') return new Date(raw - offset);
    const now = ctx.receivedAt.getTime();
    if (!reupload && fix.positioned) {
      const asLocal = Math.abs(raw - offset - now);
      const asUtc = Math.abs(raw - now);
      if (Math.min(asLocal, asUtc) <= CLOCK_DECISION_WINDOW_MS) {
        this.decideClock(session, asUtc < asLocal ? 'utc' : 'local', ctx);
        return session.clock === 'utc' ? fix.time : new Date(raw - offset);
      }
    }
    // Undecided (history or no fix yet): a raw time clearly in the future can only be a local clock east of UTC.
    if (offset > 0 && raw - now > CLOCK_FUTURE_EVIDENCE_MS) {
      this.decideClock(session, 'local', ctx);
      return new Date(raw - offset);
    }
    return fix.time;
  }

  private decideClock(session: Gt06Session, clock: 'utc' | 'local', ctx: DecodeContext): void {
    session.clock = clock;
    const zone = `UTC${session.timeZoneMinutes! >= 0 ? '+' : ''}${session.timeZoneMinutes} min`;
    ctx.warn(`gt06:clock:${session.uniqueId}`, `Device ${session.uniqueId} reports ${zone}; clock is ${clock === 'utc' ? 'UTC (zone ignored)' : 'local (zone applied)'}`);
  }

  private position(
    session: Gt06Session,
    fix: Gt06Fix,
    fixTime: Date,
    lbs: Gt06Lbs | null,
    acc: boolean | null,
    frame: Buffer,
    ctx: DecodeContext,
    extra: Record<string, unknown>,
  ): NormalizedPosition {
    const s = session.status;
    // Relay cut: on every position while cut; "restored" (false) once when it changes, so history shows both moments.
    const oilCut = s.oilCut === true ? true : s.oilCut === false && session.oilCutWritten !== false ? false : null;
    if (s.oilCut !== null) session.oilCutWritten = s.oilCut;
    if (fix.positioned) session.lastFix = { lat: fix.lat, lng: fix.lng, course: fix.course };
    // Door / input flags only while fresh: a tracker that stopped sending 0x94/0x05 must not freeze the door state.
    const inputs = session.inputs && ctx.receivedAt.getTime() - (session.inputsAt ?? 0) <= INPUTS_FRESH_MS ? session.inputs : null;
    return {
      protocol: GT06_PROTOCOL,
      uniqueId: session.uniqueId!,
      fixTime: fixTime.toISOString(),
      receivedAt: ctx.receivedAt.toISOString(),
      lat: fix.lat,
      lng: fix.lng,
      speedKph: fix.speedKph,
      course: fix.course,
      altitude: null,
      satellites: fix.satellites,
      valid: fix.positioned,
      ignition: acc ?? fix.courseAcc ?? s.ignition,
      attributes: compact({
        batteryLevel: s.batteryLevel,
        gsmSignal: s.gsmSignal,
        charging: s.charging,
        extVoltage: s.extVoltage === null ? null : round(s.extVoltage, 2),
        oilCut,
        mcc: lbs?.mcc,
        mnc: lbs?.mnc,
        lac: lbs?.lac,
        cellId: lbs?.cellId,
        ...session.sensors,
        ...(inputs ?? {}),
        ...extra,
      }),
      raw: frame.toString('hex'),
    };
  }

  /**
   * Position for a packet without GPS (RFID swipe, OBD data): stamped with the receive time at the last known
   * coordinates and marked invalid, so the processor keeps the last valid fix on the map but still sees the attributes.
   */
  private eventPosition(session: Gt06Session, frame: Buffer, ctx: DecodeContext, extra: Record<string, unknown>): NormalizedPosition {
    const last = session.lastFix ?? { lat: 0, lng: 0, course: 0 };
    const fix: Gt06Fix = { time: ctx.receivedAt, gpsInfoLength: 0, satellites: 0, lat: last.lat, lng: last.lng, speedKph: 0, course: last.course, positioned: false };
    return this.position(session, fix, ctx.receivedAt, null, null, frame, ctx, extra);
  }
}
