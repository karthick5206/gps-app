import type { AttendanceRowDto } from '@veetracer/shared';
import { buildTodayCard, clockIn, dur } from './today-card';

const tz = 'Asia/Kolkata';
const ist = (hhmm: string) => Date.parse(`2026-12-28T${hhmm}:00+05:30`);
const iso = (hhmm: string) => new Date(ist(hhmm)).toISOString();
const row = (p: Partial<AttendanceRowDto>): AttendanceRowDto =>
  ({ objectId: 'o', name: 'P', day: '2026-12-28', status: 'PRESENT', halfDay: false, firstIn: null, lastOut: null, onSiteMin: 0, workedMin: 0, officialMin: 0, personalMin: 0, unexplainedMin: 0, noSignalMin: 0, site: null, lateMin: 0, earlyMin: 0, overtimeMin: 0, branch: null, shift: '', state: null, carriedOver: false, inFix: null, outFix: null, outings: [], corrected: false, correctionNote: null, ...p }) as AttendanceRowDto;
const base = { mode: 'AUTO' as const, punchedIn: false, buttons: false, shiftStart: ist('09:00'), shiftEnd: ist('18:00'), tz };

describe('today card', () => {
  it('formats time and durations', () => {
    expect(clockIn(ist('13:53'), tz)).toBe('1:53 pm');
    expect(dur(345).en).toBe('5 h 45 min');
    expect(dur(38).hi).toBe('38 मिनट');
  });

  it('before the shift: not checked in, starts in', () => {
    const c = buildTodayCard({ ...base, row: row({}), now: ist('08:35') });
    expect(c.tone).toBe('OFF');
    expect(c.title.en).toBe('Not checked in yet');
    expect(c.subtitle?.en).toBe('Your shift starts at 9:00 am · in 25 min');
  });

  it('at the office: counting, place, time left, events', () => {
    const c = buildTodayCard({ ...base, row: row({ firstIn: iso('09:02'), state: 'INSIDE', site: 'Head Office', workedMin: 345, selfieAt: iso('09:03') }), now: ist('14:45') });
    expect(c.tone).toBe('GO');
    expect(c.title.en).toBe('Your time is counting');
    expect(c.subtitle?.en).toBe('At Head Office');
    expect(c.big.en).toBe('5 h 45 min');
    expect(c.tag?.en).toBe('3 h 15 min left');
    expect(c.events.map((e) => e.title.en)).toEqual(['Arrived', 'Selfie sent']);
  });

  it('approved check-in outside the office reads plainly (no "Inside Away from the work site")', () => {
    const c = buildTodayCard({ ...base, mode: 'OFFICE', buttons: true, punchedIn: true, shiftStart: ist('05:00'), shiftEnd: ist('17:23'), row: row({ firstIn: iso('13:53'), state: 'INSIDE', site: 'Away from the work site', workedMin: 38, selfieAt: iso('14:05'), videoAt: iso('14:05'), punches: [{ kind: 'IN', at: iso('13:53'), site: 'Away from the work site', via: 'OFFSITE', offsite: 'APPROVED' }] }), now: ist('14:31') });
    expect(c.tone).toBe('GO');
    expect(c.subtitle?.en).toBe('Outside the office · approved by your admin');
    expect(c.events.map((e) => [e.title.en, e.sub?.en ?? null])).toEqual([['Checked in', 'Outside the office'], ['Selfie and video sent', null]]);
  });

  it('waiting for the admin', () => {
    const c = buildTodayCard({ ...base, mode: 'OFFICE', buttons: true, punchedIn: true, row: row({ punches: [{ kind: 'IN', at: iso('09:20'), site: 'Away from the work site', via: 'OFFSITE', offsite: 'PENDING' }] }), now: ist('10:30') });
    expect(c.tone).toBe('WAIT');
    expect(c.big.en).toBe('1 h 10 min');
    expect(c.tag?.en).toBe('Not counted yet');
  });

  it('stepped out during the shift', () => {
    const c = buildTodayCard({ ...base, row: row({ firstIn: iso('09:02'), state: 'OUT', site: 'Head Office', workedMin: 280, outings: [{ leftAt: iso('13:45'), returnedAt: null, minutes: 35, kind: 'UNEXPLAINED', note: null, site: 'Head Office', fix: null }] }), now: ist('14:20') });
    expect(c.tone).toBe('AWAY');
    expect(c.subtitle?.en).toBe('Since 1:45 pm · time is paused');
    expect(c.tag?.en).toBe('Away 35 min');
    expect(c.bar?.map((b) => b.kind)).toEqual(['WORKED', 'AWAY']);
  });

  it('checked out: done for today', () => {
    const c = buildTodayCard({ ...base, mode: 'OFFICE', buttons: true, punchedIn: false, row: row({ firstIn: iso('09:02'), lastOut: iso('18:04'), state: null, workedMin: 540, punches: [{ kind: 'IN', at: iso('09:02'), site: 'Head Office' }, { kind: 'OUT', at: iso('18:04'), site: 'Head Office' }] }), now: ist('18:30') });
    expect(c.tone).toBe('OFF');
    expect(c.title.en).toBe('Done for today');
    expect(c.subtitle?.en).toBe('Full day done · see you tomorrow');
  });

  it('keeps only the last three events', () => {
    const c = buildTodayCard({ ...base, row: row({ firstIn: iso('09:02'), state: 'INSIDE', site: 'HO', workedMin: 300, selfieAt: iso('09:03'), outings: [{ leftAt: iso('11:00'), returnedAt: iso('11:20'), minutes: 20, kind: 'OFFICIAL', note: null, site: 'HO', fix: null }, { leftAt: iso('13:00'), returnedAt: iso('13:30'), minutes: 30, kind: 'UNEXPLAINED', employeeKind: 'PERSONAL', note: null, site: 'HO', fix: null }] }), now: ist('15:00') });
    expect(c.events).toHaveLength(3);
    expect(c.moreEvents).toBe(3);
    expect(c.events[1].sub?.en).toBe('Personal');
  });
});
