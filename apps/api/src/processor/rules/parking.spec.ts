import { AlertTypeCode, EffectiveAlertSetting, nextParkingStart, parkingArmedWindow, parkingScheduleError } from '@veetracer/shared';
import { resolveEffectiveSettings } from '../../alerts/logic/settings-resolution';
import { emptyAlertState, EvalContext, evaluatePosition, RuleInput } from './evaluate';

const TZ = 'Asia/Kolkata';
// Monday 2026-10-19 23:00 IST.
const MON_2300 = Date.parse('2026-10-19T17:30:00Z');
const min = (m: number) => MON_2300 + m * 60_000;

const settings = (): Map<AlertTypeCode, EffectiveAlertSetting> =>
  new Map(resolveEffectiveSettings({ groups: [], object: {} }, ['ignition', 'sos', 'power_cut'], [], MON_2300).map((s) => [s.alertType, s]));

let ids = 0;
const armed = (alarmAllAlerts = true): EvalContext => ({
  settings: settings(),
  geofences: [],
  timezone: TZ,
  newId: () => `p-${++ids}`,
  parking: { start: min(-60), end: min(420), alarmAllAlerts },
});

const object = { objectId: 'o1', companyId: 'c1', branchId: null, name: 'Car 01', plateNumber: 'TN-01', deviceId: 'd1', speedLimitKph: 60 };
const at = (t: number, p: Partial<RuleInput> = {}): RuleInput => ({ object, fixTime: t, receivedAt: t, lat: 13.08, lng: 80.27, speedKph: 0, ignition: false, attributes: {}, ...p });

describe('parking mode windows', () => {
  const nights = [{ days: [1, 2, 3, 4, 5], startMin: 22 * 60, endMin: 6 * 60 }];

  it('is armed from the start day into the next morning (overnight window)', () => {
    expect(parkingArmedWindow(nights, MON_2300, TZ)).toEqual({ start: min(-60), end: min(420) });
    // Tuesday 05:59 IST: still Monday night's window.
    expect(parkingArmedWindow(nights, min(419), TZ)).not.toBeNull();
    // Tuesday 06:00: over.
    expect(parkingArmedWindow(nights, min(420), TZ)).toBeNull();
  });

  it('is not armed on a day that is not chosen, and finds the next start', () => {
    const sat2300 = MON_2300 + 5 * 86_400_000;
    expect(parkingArmedWindow(nights, sat2300, TZ)).toBeNull();
    // Next: Monday 22:00, 47 hours later.
    expect(nextParkingStart(nights, sat2300, TZ)).toBe(sat2300 + 47 * 3_600_000);
  });

  it('validates the schedule', () => {
    expect(parkingScheduleError({ enabled: true, windows: [], alarmAllAlerts: true })).toMatch(/Add a time window/);
    expect(parkingScheduleError({ enabled: true, windows: [{ days: [], startMin: 0, endMin: 60 }], alarmAllAlerts: true })).toMatch(/at least one day/);
    expect(parkingScheduleError({ enabled: true, windows: nights, alarmAllAlerts: true })).toBeNull();
  });
});

describe('parking mode armed while the vehicle is still being driven', () => {
  const breaches = (out: { alerts: { type: string }[] }) => out.alerts.filter((a) => a.type === 'PARKING_BREACH').length;
  // Real case (TN 09 BB 9421, 3 Dec): armed 22:00 while driving home; a slow moment on the way became the "parked"
  // point and the real parking place 1.15 km on raised a breach every 10 minutes all night.
  it('waits until it is parked (ignition off) and guards from there, with no breach on the way home', () => {
    const c = armed();
    const state = emptyAlertState();
    const out = [
      evaluatePosition(at(min(0), { ignition: true, speedKph: 14 }), state, c),
      evaluatePosition(at(min(5), { ignition: true, speedKph: 3, lat: 13.081 }), state, c), // traffic stop
      evaluatePosition(at(min(10), { ignition: true, speedKph: 30, lat: 13.085 }), state, c),
      evaluatePosition(at(min(15), { ignition: false, speedKph: 0, lat: 13.0904 }), state, c), // parked at home
      evaluatePosition(at(min(30), { ignition: false, speedKph: 0, lat: 13.0904 + 40 / 111_320 }), state, c), // wobble
      evaluatePosition(at(min(60), { ignition: false, speedKph: 0, lat: 13.0904 }), state, c),
    ].map(breaches);
    expect(out).toEqual([0, 0, 0, 0, 0, 0]);
    // Once parked it is guarded: starting it again is a breach.
    expect(breaches(evaluatePosition(at(min(90), { ignition: true, lat: 13.0904 }), state, c))).toBe(1);
  });

  it('a vehicle standing still 1.15 km from any earlier point is no breach (no parked-spot distance)', () => {
    const c = armed();
    const state = emptyAlertState();
    // State saved by v1.37.1 (with a wrong parked point) is ignored: only movement counts.
    state.pk = { win: min(-60), lastBreach: min(-10), ...({ lat: 13.08, lng: 80.27 } as object) };
    expect(breaches(evaluatePosition(at(min(0), { ignition: false, lat: 13.0904 }), state, c))).toBe(0);
    expect(breaches(evaluatePosition(at(min(15), { ignition: false, lat: 13.0904 }), state, c))).toBe(0);
  });

  it('tracker without ignition: stopped 3 minutes counts as parked', () => {
    const c = armed();
    const state = emptyAlertState();
    evaluatePosition(at(min(0), { ignition: null, speedKph: 40 }), state, c);
    evaluatePosition(at(min(5), { ignition: null, speedKph: 0, lat: 13.09 }), state, c);
    evaluatePosition(at(min(9), { ignition: null, speedKph: 0, lat: 13.09 }), state, c); // parked here
    expect(breaches(evaluatePosition(at(min(30), { ignition: null, speedKph: 0, lat: 13.09 + 40 / 111_320 }), state, c))).toBe(0);
    evaluatePosition(at(min(40), { ignition: null, speedKph: 20, lat: 13.091 }), state, c);
    expect(breaches(evaluatePosition(at(min(40.5), { ignition: null, speedKph: 22, lat: 13.092 }), state, c))).toBe(1);
  });
});

describe('parking mode breach', () => {
  it('raises a breach when the ignition comes on, marked as an alarm', () => {
    const c = armed();
    const state = emptyAlertState();
    expect(evaluatePosition(at(min(0)), state, c).alerts).toHaveLength(0);
    const out = evaluatePosition(at(min(1), { ignition: true }), state, c);
    const breach = out.alerts.find((a) => a.type === 'PARKING_BREACH')!;
    expect(breach.message).toMatch(/ignition on/);
    expect(breach.data.parkingAlarm).toBe(true);
    expect(breach.ackRequired).toBe(true);
  });

  it('raises a breach when the vehicle is moved with the engine off (towing): two fixes in a row at 8 km/h or more', () => {
    const c = armed();
    const state = emptyAlertState();
    evaluatePosition(at(min(0)), state, c);
    expect(evaluatePosition(at(min(2), { speedKph: 12, lat: 13.081 }), state, c).alerts).toHaveLength(0);
    const out = evaluatePosition(at(min(2.2), { speedKph: 15, lat: 13.082 }), state, c);
    expect(out.alerts.find((a) => a.type === 'PARKING_BREACH')?.message).toMatch('moving at 15 km/h');
  });

  it('one GPS speed glitch while parked is no breach', () => {
    const c = armed();
    const state = emptyAlertState();
    evaluatePosition(at(min(0)), state, c);
    expect(evaluatePosition(at(min(1), { speedKph: 11 }), state, c).alerts).toHaveLength(0);
    expect(evaluatePosition(at(min(1.2), { speedKph: 0 }), state, c).alerts).toHaveLength(0);
    expect(evaluatePosition(at(min(15), { speedKph: 9 }), state, c).alerts).toHaveLength(0); // next glitch 14 min later
  });

  it('ignores GPS wobble while parked and repeats a lasting breach only after 10 minutes', () => {
    const c = armed();
    const state = emptyAlertState();
    evaluatePosition(at(min(0)), state, c);
    expect(evaluatePosition(at(min(1), { lat: 13.08 + 40 / 111_320 }), state, c).alerts).toHaveLength(0);
    evaluatePosition(at(min(1.8), { speedKph: 25, lat: 13.0805 }), state, c);
    const first = evaluatePosition(at(min(2), { speedKph: 30, lat: 13.081 }), state, c).alerts.filter((a) => a.type === 'PARKING_BREACH');
    const soon = evaluatePosition(at(min(5), { speedKph: 30, lat: 13.083 }), state, c).alerts.filter((a) => a.type === 'PARKING_BREACH');
    const later = evaluatePosition(at(min(13), { speedKph: 30, lat: 13.09 }), state, c).alerts.filter((a) => a.type === 'PARKING_BREACH');
    expect([first.length, soon.length, later.length]).toEqual([1, 0, 1]);
  });

  it('rings other alerts as alarms only with "every alert"', () => {
    const sos = (c: EvalContext) => evaluatePosition(at(min(0), { attributes: { alarm: 'sos' } }), emptyAlertState(), c).alerts.find((a) => a.type === 'SOS')!;
    expect(sos(armed(true)).data.parkingAlarm).toBe(true);
    expect(sos(armed(false)).data.parkingAlarm).toBeUndefined();
  });

  it('does nothing when not armed', () => {
    const c: EvalContext = { ...armed(), parking: null };
    expect(evaluatePosition(at(min(0), { ignition: true, speedKph: 40 }), emptyAlertState(), c).alerts.some((a) => a.type === 'PARKING_BREACH')).toBe(false);
  });
});
