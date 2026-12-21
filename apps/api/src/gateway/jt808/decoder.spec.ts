import { DecodeContext } from '../protocol';
import { decodeMessage, encodeMessage, escape808, Jt808Msg, split808, unescape808 } from './codec';
import { Jt808Decoder, Jt808Session } from './decoder';

const BCD6 = Buffer.from('013912345678', 'hex');
const T2013 = { terminalBcd: BCD6, version2019: false, protocolVersion: null };
const T2019 = { terminalBcd: Buffer.from('00000000013912345678', 'hex'), version2019: true, protocolVersion: 1 };

const bcdTime = (d: Date) => Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14), 'hex');

interface LocOpts {
  alarm?: number;
  status?: number;
  lat?: number;
  lng?: number;
  speedKph?: number;
  /** Device clock time as written (zone already applied). */
  clock: Date;
  extras?: [number, Buffer][];
}
function locationBody(o: LocOpts): Buffer {
  const b = Buffer.alloc(28);
  b.writeUInt32BE(o.alarm ?? 0, 0);
  b.writeUInt32BE(o.status ?? 0b11, 4); // ACC on, positioned
  b.writeUInt32BE(Math.round((o.lat ?? 13.0827) * 1e6), 8);
  b.writeUInt32BE(Math.round((o.lng ?? 80.2707) * 1e6), 12);
  b.writeInt16BE(12, 16);
  b.writeUInt16BE(Math.round((o.speedKph ?? 42.5) * 10), 18);
  b.writeUInt16BE(90, 20);
  bcdTime(o.clock).copy(b, 22);
  const extras = (o.extras ?? []).map(([id, v]) => Buffer.concat([Buffer.from([id, v.length]), v]));
  return Buffer.concat([b, ...extras]);
}

const NOW = new Date('2026-10-19T06:30:00Z');
const plus = (min: number) => new Date(NOW.getTime() + min * 60_000);

function harness() {
  const decoder = new Jt808Decoder();
  const session: Jt808Session = decoder.createSession();
  const unparsed = jest.fn();
  const warn = jest.fn();
  const ctx: DecodeContext = { receivedAt: NOW, remote: 'test', unparsed, warn };
  const feed = (wire: Buffer) => {
    const { frames } = decoder.split(wire);
    return frames.map((f) => decoder.decode(f, session, ctx));
  };
  return { decoder, session, feed, unparsed, warn };
}

describe('JT/T 808 codec', () => {
  it('escapes and unescapes 0x7E / 0x7D', () => {
    const raw = Buffer.from([0x30, 0x7e, 0x08, 0x7d, 0x55]);
    expect(escape808(raw)).toEqual(Buffer.from([0x30, 0x7d, 0x02, 0x08, 0x7d, 0x01, 0x55]));
    expect(unescape808(escape808(raw))).toEqual(raw);
  });

  it('decodes a hand-checked 2013 heartbeat frame', () => {
    // 0x0002, empty body, terminal 013912345678, serial 1; checksum = XOR of the header bytes.
    const head = Buffer.from('000200000139123456780001', 'hex');
    let c = 0;
    for (const b of head) c ^= b;
    const frame = Buffer.concat([Buffer.from([0x7e]), head, Buffer.from([c]), Buffer.from([0x7e])]);
    const { frames } = split808(frame);
    const m = decodeMessage(frames[0]);
    expect(m.header).toMatchObject({ msgId: 2, terminalId: '13912345678', serial: 1, version2019: false });
    expect(m.body.length).toBe(0);
  });

  it('splits back-to-back and partial frames', () => {
    const a = encodeMessage(Jt808Msg.HEARTBEAT, T2013, 1, Buffer.alloc(0));
    const b = encodeMessage(Jt808Msg.HEARTBEAT, T2013, 2, Buffer.alloc(0));
    const wire = Buffer.concat([Buffer.from('zz'), a, b.subarray(0, 5)]);
    const r = split808(wire);
    expect(r.frames).toHaveLength(1);
    expect(r.dropped).toBe(1);
    expect(r.rest).toEqual(b.subarray(0, 5));
    expect(split808(Buffer.concat([r.rest, b.subarray(5)])).frames).toHaveLength(1);
  });

  it('rejects a bad checksum', () => {
    const f = encodeMessage(Jt808Msg.HEARTBEAT, T2013, 1, Buffer.alloc(0));
    f[f.length - 2] ^= 0xff;
    expect(() => decodeMessage(split808(f).frames[0])).toThrow('bad checksum');
  });
});

describe('Jt808Decoder', () => {
  it('answers registration with an auth code and auth / heartbeat with a general response', () => {
    const { feed } = harness();
    const [reg] = feed(encodeMessage(Jt808Msg.REGISTER, T2013, 7, Buffer.alloc(37)));
    const regReply = decodeMessage(split808(reg.replies[0]).frames[0]);
    expect(regReply.header.msgId).toBe(Jt808Msg.REGISTER_RESPONSE);
    expect(regReply.body.readUInt16BE(0)).toBe(7);
    expect(regReply.body[2]).toBe(0);
    expect(regReply.body.subarray(3).toString('ascii')).toBe('13912345678');

    const [hb] = feed(encodeMessage(Jt808Msg.HEARTBEAT, T2013, 8, Buffer.alloc(0)));
    const ack = decodeMessage(split808(hb.replies[0]).frames[0]);
    expect(ack.header.msgId).toBe(Jt808Msg.PLATFORM_RESPONSE);
    expect([ack.body.readUInt16BE(0), ack.body.readUInt16BE(2), ack.body[4]]).toEqual([8, Jt808Msg.HEARTBEAT, 0]);
  });

  it('decodes a location report and detects an IST device clock', () => {
    const { feed, session } = harness();
    const body = locationBody({
      clock: new Date(NOW.getTime() + 330 * 60_000),
      extras: [
        [0x01, Buffer.from([0, 0, 0x30, 0x39])], // 1234.5 km
        [0x30, Buffer.from([20])],
        [0x31, Buffer.from([11])],
      ],
    });
    const [r] = feed(encodeMessage(Jt808Msg.LOCATION, T2013, 9, body));
    expect(r.replies).toHaveLength(1);
    const p = r.positions[0];
    expect(p).toMatchObject({ protocol: 'jt808', uniqueId: '13912345678', fixTime: NOW.toISOString(), speedKph: 42.5, course: 90, altitude: 12, satellites: 11, valid: true, ignition: true });
    expect(p.lat).toBeCloseTo(13.0827, 5);
    expect(p.lng).toBeCloseTo(80.2707, 5);
    expect(p.attributes).toMatchObject({ odometerM: 1_234_500, gsmSignal: 3 });
    expect(session.clockZone).toBe(330);
  });

  it('defaults to GMT+8 (the spec) and handles the 2019 header', () => {
    const { feed } = harness();
    const [r] = feed(encodeMessage(Jt808Msg.LOCATION, T2019, 1, locationBody({ clock: new Date(NOW.getTime() + 480 * 60_000 - 60_000) })));
    expect(r.positions[0].fixTime).toBe(plus(-1).toISOString());
    expect(r.positions[0].uniqueId).toBe('13912345678');
    // The reply echoes the 2019 header format.
    expect(decodeMessage(split808(r.replies[0]).frames[0]).header.version2019).toBe(true);
  });

  it('applies S / W hemisphere bits', () => {
    const { feed } = harness();
    const [r] = feed(encodeMessage(Jt808Msg.LOCATION, T2013, 1, locationBody({ status: 0b1111, clock: NOW })));
    expect(r.positions[0].lat).toBeLessThan(0);
    expect(r.positions[0].lng).toBeLessThan(0);
  });

  it('reports an alarm bit once when it rises', () => {
    const { feed } = harness();
    const send = (alarm: number) => feed(encodeMessage(Jt808Msg.LOCATION, T2013, 1, locationBody({ alarm, clock: NOW })))[0].positions[0].attributes.alarm;
    expect(send(1)).toBe('sos');
    expect(send(1)).toBeUndefined(); // still set
    expect(send(1 | (1 << 8))).toBe('powerCut');
    expect(send(0)).toBeUndefined();
    expect(send(1)).toBe('sos');
  });

  it('names JT808 power / GPS / anti-theft bits and reports vendor bits as alarm_bit<n>; ignores pre-warnings', () => {
    const { feed } = harness();
    const send = (alarm: number) => feed(encodeMessage(Jt808Msg.LOCATION, T2013, 1, locationBody({ alarm, clock: NOW })))[0].positions[0].attributes.alarm;
    expect(send(1 << 7)).toBe('powerLow');
    expect(send(1 << 5)).toBe('gpsAntennaCut');
    expect(send(1 << 28)).toBe('towing');
    expect(send((1 << 31) >>> 0)).toBe('illegalDoorOpen');
    expect(send(1 << 15)).toBe('alarm_bit15');
    expect(send(0)).toBeUndefined();
    expect(send(1 << 13)).toBeUndefined(); // overspeed pre-warning
  });

  it('decodes ADAS / DMS events', () => {
    const { feed } = harness();
    const adas = Buffer.alloc(47);
    adas[4] = 1; // started
    adas[5] = 1; // FCW
    adas[6] = 2;
    const dms = Buffer.alloc(47);
    dms[4] = 0;
    dms[5] = 2; // phone
    const [r] = feed(encodeMessage(Jt808Msg.LOCATION, T2013, 1, locationBody({ clock: NOW, extras: [[0x64, adas], [0x65, dms]] })));
    expect(r.positions[0].attributes).toMatchObject({ adas: 'fcw', adasLevel: 2, dms: 'phone', event: 'fcw' });
  });

  it('blind spot (0x67) and the camera\'s aggressive driving (0x70) become bsd / harsh alarms', () => {
    const { feed } = harness();
    const bsd = Buffer.alloc(41);
    bsd.writeUInt32BE(9, 0);
    bsd[5] = 3; // right rear
    const harsh = Buffer.alloc(8);
    harsh[5] = 2; // harsh braking
    const [r] = feed(encodeMessage(Jt808Msg.LOCATION, T2013, 1, locationBody({ clock: NOW, extras: [[0x67, bsd], [0x70, harsh]] })));
    expect(r.positions[0].attributes).toMatchObject({ bsd: 'rightRear', bsdId: 9, alarm: 'harshBraking' });
  });

  it('DMS 16 / 17 and ADAS 16 / 17 are named (auto capture, driver change, road sign), not unknown', () => {
    const { feed } = harness();
    const adas = Buffer.alloc(47);
    adas[5] = 16;
    const dms = Buffer.alloc(47);
    dms[5] = 17;
    const [r] = feed(encodeMessage(Jt808Msg.LOCATION, T2013, 1, locationBody({ clock: NOW, extras: [[0x64, adas], [0x65, dms]] })));
    expect(r.positions[0].attributes).toMatchObject({ adas: 'roadSign', dms: 'driverChange' });
  });

  it('driver card / face-ID login (0x0702) puts driverId on the next points; logout clears it', () => {
    const { feed } = harness();
    const name = Buffer.from('RAVI', 'latin1');
    const cert = Buffer.alloc(20);
    cert.write('TN0720190012345', 'latin1');
    const login = Buffer.concat([Buffer.from([1, 0x26, 0x12, 0x19, 0x21, 0x30, 0x00, 0, name.length]), name, cert, Buffer.from([0]), Buffer.from('20301231', 'hex')]);
    feed(encodeMessage(Jt808Msg.DRIVER_ID, T2013, 1, login));
    const [a] = feed(encodeMessage(Jt808Msg.LOCATION, T2013, 2, locationBody({ clock: NOW })));
    expect(a.positions[0].attributes).toMatchObject({ driverId: 'TN0720190012345', driverCardName: 'RAVI', event: 'rfid' });
    const [b] = feed(encodeMessage(Jt808Msg.LOCATION, T2013, 3, locationBody({ clock: NOW })));
    expect(b.positions[0].attributes).toMatchObject({ driverId: 'TN0720190012345' });
    expect(b.positions[0].attributes.event).toBeUndefined();
    feed(encodeMessage(Jt808Msg.DRIVER_ID, T2013, 4, Buffer.from([2, 0x26, 0x12, 0x19, 0x22, 0x00, 0x00])));
    const [c] = feed(encodeMessage(Jt808Msg.LOCATION, T2013, 5, locationBody({ clock: NOW })));
    expect(c.positions[0].attributes.driverId).toBeUndefined();
    expect(c.positions[0].attributes.event).toBe('driverCardLogout');
  });

  it('0x0900 type A1 gives the vehicle voltage on the next points; other transparent types are logged', () => {
    const { feed, unparsed } = harness();
    const [ack] = feed(encodeMessage(Jt808Msg.TRANSPARENT, T2013, 1, Buffer.from('a103001b0af8', 'hex')));
    expect(ack.replies).toHaveLength(1);
    const [r] = feed(encodeMessage(Jt808Msg.LOCATION, T2013, 2, locationBody({ clock: NOW })));
    expect(r.positions[0].attributes.extVoltage).toBe(28.08);
    feed(encodeMessage(Jt808Msg.TRANSPARENT, T2013, 3, Buffer.from('f001', 'hex')));
    expect(unparsed).toHaveBeenCalledWith(expect.stringContaining('0xf0'), expect.anything(), expect.anything());
  });

  it('per-channel video faults (0x15 / 0x16), storage faults (0x17) and 1078 abnormal driving (0x18)', () => {
    const { feed } = harness();
    const lost = Buffer.alloc(4);
    lost.writeUInt32BE(0b10, 0); // channel 2
    const covered = Buffer.alloc(4);
    covered.writeUInt32BE(0b101, 0); // channels 1 and 3
    const disk = Buffer.from([0x00, 0x01]); // disk 1
    const abnormal = Buffer.from([0x00, 0b10, 0]); // phone
    const [r] = feed(encodeMessage(Jt808Msg.LOCATION, T2013, 1, locationBody({ clock: NOW, extras: [[0x15, lost], [0x16, covered], [0x17, disk], [0x18, abnormal]] })));
    expect(r.positions[0].attributes).toMatchObject({ videoLostCh: '2', videoBlockedCh: '1,3', storageFaultDisk: '1', dms: 'phone' });
  });

  it('DMS type 8 is no seat belt (the dashcam stamps its photos BELT)', () => {
    const { feed } = harness();
    const dms = Buffer.alloc(47);
    dms[5] = 8;
    const [r] = feed(encodeMessage(Jt808Msg.LOCATION, T2013, 1, locationBody({ clock: NOW, extras: [[0x65, dms]] })));
    expect(r.positions[0].attributes).toMatchObject({ dms: 'seatbelt', seatbelt: false });
  });

  it('DMS type 22 is a phone call (the dashcam photos show the driver on the phone)', () => {
    const { feed } = harness();
    const dms = Buffer.alloc(47);
    dms[5] = 22;
    const [r] = feed(encodeMessage(Jt808Msg.LOCATION, T2013, 1, locationBody({ clock: NOW, extras: [[0x65, dms]] })));
    expect(r.positions[0].attributes).toMatchObject({ dms: 'phone' });
  });

  it('marks batch (blind-area) uploads as reupload and never raises alarms from them', () => {
    const { feed } = harness();
    const items = [locationBody({ alarm: 1, clock: NOW }), locationBody({ clock: NOW })];
    const head = Buffer.from([0, 2, 1]);
    const body = Buffer.concat([head, ...items.flatMap((i) => [Buffer.from([0, i.length]), i])]);
    const [r] = feed(encodeMessage(Jt808Msg.BATCH, T2013, 1, body));
    expect(r.positions).toHaveLength(2);
    expect(r.positions.every((p) => p.attributes.reupload === true && p.attributes.alarm === undefined)).toBe(true);
  });

  const batchOf = (type: number, items: Buffer[]) => Buffer.concat([Buffer.from([0, items.length, type]), ...items.flatMap((i) => [Buffer.from([0, i.length]), i])]);

  it('normal batch (type 0): a recent SOS still alerts, points over 10 minutes old are history', () => {
    const { feed } = harness();
    const items = [locationBody({ alarm: 1, clock: plus(-60) }), locationBody({ clock: plus(-1) }), locationBody({ alarm: 1, clock: NOW })];
    const [r] = feed(encodeMessage(Jt808Msg.BATCH, T2013, 1, batchOf(0, items)));
    expect(r.positions.map((p) => [p.attributes.alarm, p.attributes.reupload])).toEqual([[undefined, true], [undefined, undefined], ['sos', undefined]]);
  });

  it('an older batch point does not make a standing alarm rise again', () => {
    const { feed } = harness();
    const [a] = feed(encodeMessage(Jt808Msg.LOCATION, T2013, 1, locationBody({ alarm: 1, clock: NOW })));
    expect(a.positions[0].attributes.alarm).toBe('sos');
    feed(encodeMessage(Jt808Msg.BATCH, T2013, 2, batchOf(0, [locationBody({ clock: plus(-1) })])));
    const [b] = feed(encodeMessage(Jt808Msg.LOCATION, T2013, 3, locationBody({ alarm: 1, clock: NOW })));
    expect(b.positions[0].attributes.alarm).toBeUndefined();
  });

  it.each([['2013', 20, 7, 0], ['2013 as printed', 20, 7, 8], ['2019', 30, 30, 0]])('reads model and firmware (0x0107, %s layout)', (_n, modelLen, idLen, pad) => {
    const { decoder, session, feed } = harness();
    feed(encodeMessage(Jt808Msg.HEARTBEAT, T2013, 1, Buffer.alloc(0)));
    expect(decodeMessage(split808(decoder.encodeCommand('#8107', session, 77)).frames[0]).header.msgId).toBe(0x8107);
    const fixed = (s: string, n: number) => { const b = Buffer.alloc(n); b.write(s, 'latin1'); return b; };
    const body = Buffer.concat([Buffer.from([0, 1]), fixed('ACME', 5), fixed('DC-200', modelLen), fixed('ID1', idLen), Buffer.alloc(pad),
      Buffer.from('89911234567890123456', 'hex'), Buffer.from([2]), Buffer.from('H1'), Buffer.from([4]), Buffer.from('V2.3'), Buffer.from([1, 0x20])]);
    const [r] = feed(encodeMessage(Jt808Msg.ATTRIBUTES_RESPONSE, T2013, 2, body));
    expect(r.commandResponses).toEqual([expect.objectContaining({ ref: 77, text: 'Maker: ACME, Model: DC-200, ID: ID1, Hardware: H1, Firmware: V2.3, SIM: 89911234567890123456' })]);
  });

  it('reads settings (0x8106 → 0x0104) and hides dial-up passwords', () => {
    const { decoder, session, feed } = harness();
    feed(encodeMessage(Jt808Msg.HEARTBEAT, T2013, 1, Buffer.alloc(0)));
    const q = decodeMessage(split808(decoder.encodeCommand('#8106', session, 78)).frames[0]);
    expect(q.body.length).toBe(1 + q.body[0] * 4);
    const param = (id: number, v: Buffer) => { const h = Buffer.alloc(5); h.writeUInt32BE(id, 0); h[4] = v.length; return Buffer.concat([h, v]); };
    const head = Buffer.from([q.header.serial >> 8, q.header.serial & 0xff, 3]);
    const body = Buffer.concat([head, param(0x13, Buffer.from('10.0.0.1')), param(0x18, Buffer.from([0, 0, 0x1a, 0x98])), param(0x12, Buffer.from('secret'))]);
    const [r] = feed(encodeMessage(Jt808Msg.PARAMS_RESPONSE, T2013, 2, body));
    expect(r.commandResponses?.[0]).toMatchObject({ ref: 78, text: 'Main server: 10.0.0.1, TCP port: 6808, 0x0012: (hidden)' });
  });

  it('reassembles sub-packaged messages', () => {
    const { feed } = harness();
    const body = locationBody({ clock: NOW });
    const part = (index: number, serial: number, chunk: Buffer) => {
      const f = encodeMessage(Jt808Msg.LOCATION, T2013, serial, chunk);
      // Re-encode with the sub-package bit and package fields (encodeMessage writes plain headers).
      const raw = split808(f).frames[0];
      const head = Buffer.from(raw.subarray(0, 12));
      head.writeUInt16BE((chunk.length & 0x3ff) | 0x2000, 2);
      const pk = Buffer.from([0, 2, 0, index]);
      const inner = Buffer.concat([head, pk, chunk]);
      let c = 0;
      for (const b of inner) c ^= b;
      return Buffer.concat([Buffer.from([0x7e]), escape808(Buffer.concat([inner, Buffer.from([c])])), Buffer.from([0x7e])]);
    };
    const [a] = feed(part(1, 20, body.subarray(0, 10)));
    expect(a.positions).toHaveLength(0);
    expect(a.replies).toHaveLength(1);
    const [b] = feed(part(2, 21, body.subarray(10)));
    expect(b.positions).toHaveLength(1);
  });

  it('encodes commands and matches the terminal general response', () => {
    const { decoder, session, feed } = harness();
    feed(encodeMessage(Jt808Msg.HEARTBEAT, T2013, 1, Buffer.alloc(0)));
    const out = decodeMessage(split808(decoder.encodeCommand('#8105:4', session, 555)).frames[0]);
    expect(out.header).toMatchObject({ msgId: 0x8105, terminalId: '13912345678' });
    expect([...out.body]).toEqual([4]);

    const reply = Buffer.alloc(5);
    reply.writeUInt16BE(out.header.serial, 0);
    reply.writeUInt16BE(0x8105, 2);
    const [r] = feed(encodeMessage(Jt808Msg.TERMINAL_RESPONSE, T2013, 2, reply));
    expect(r.commandResponses).toEqual([{ ref: 555, text: 'OK (0x8105)' }]);

    const tts = decodeMessage(split808(decoder.encodeCommand('Slow down', session, 556)).frames[0]);
    expect(tts.header.msgId).toBe(Jt808Msg.TEXT);
    expect(tts.body.subarray(1).toString('ascii')).toBe('Slow down');
  });

  it('logs malformed frames instead of throwing', () => {
    const { feed, unparsed } = harness();
    const [r] = feed(encodeMessage(Jt808Msg.LOCATION, T2013, 1, Buffer.alloc(10)));
    expect(r.positions).toHaveLength(0);
    expect(unparsed).toHaveBeenCalled();
  });
});
