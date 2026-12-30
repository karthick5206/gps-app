import { alarmName } from './decoder';

// Concox "GPS Tracker Communication Protocol" V2.9 (V5 + GT800), alarm table.
describe('Concox alarm table (V2.9)', () => {
  it('names the driving alarms as the document does', () => {
    expect(alarmName(0x29)).toBe('harshAcceleration');
    expect(alarmName(0x30)).toBe('harshBraking');
    expect(alarmName(0x2a)).toBe('harshCornering');
    expect(alarmName(0x2b)).toBe('harshCornering');
    expect(alarmName(0x4c)).toBe('harshCornering');
    expect(alarmName(0x2c)).toBe('crash');
    expect(alarmName(0x2d)).toBe('rollover');
  });

  it('names security and status codes, and keeps unknown codes visible', () => {
    expect(alarmName(0x17)).toBe('jamming');
    expect(alarmName(0x10)).toBe('simChange');
    expect(alarmName(0x3e)).toBe('sos');
    expect(alarmName(0x0c)).toBe('powerOn');
    expect(alarmName(0x4e)).toBe('alarm_78');
  });
});
