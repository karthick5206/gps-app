import { offlineMessage, offlineSuspicion } from './offline-alerts.service';

describe('offline alert: suspicious silences', () => {
  it('power cut just before wins, then moving / engine on, else ordinary', () => {
    expect(offlineSuspicion({ ignition: false, wentOfflineFrom: { status: 'OFF', speedKph: 0 } }, true)).toBe('POWER');
    expect(offlineSuspicion({ ignition: true, wentOfflineFrom: { status: 'RUNNING', speedKph: 48 } }, false)).toBe('DRIVING');
    expect(offlineSuspicion({ ignition: true, wentOfflineFrom: { status: 'IDLE', speedKph: 0 } }, false)).toBe('DRIVING');
    expect(offlineSuspicion({ ignition: false, wentOfflineFrom: { status: 'OFF', speedKph: 0 } }, false)).toBeNull();
    expect(offlineSuspicion({ ignition: null }, false)).toBeNull(); // went offline before this release
  });

  it('says what may have happened', () => {
    expect(offlineMessage('12 min', 'DRIVING', { status: 'RUNNING', speedKph: 47.6 }, null)).toBe(
      'Went silent while driving at 48 km/h (12 min without data): check for a removed SIM, cut wires or a jammer',
    );
    expect(offlineMessage('12 min', 'DRIVING', { status: 'IDLE', speedKph: 0 }, null)).toMatch(/^Went silent with the engine on/);
    expect(offlineMessage('12 min', 'POWER', null, null)).toMatch(/^Tracker lost power and went silent/);
    expect(offlineMessage('12 min', null, null, null)).toBe('No data for 12 min');
    expect(offlineMessage('12 min', null, null, 'Data Saver is on')).toBe('No data for 12 min · likely: Data Saver is on');
  });
});
