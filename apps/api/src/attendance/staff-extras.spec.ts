import { attendanceOf, compareVersions, holidayError, noticeError, requestPolicyError, DEFAULT_REQUEST_POLICY } from '@veetracer/shared';
import { dayLabel } from './month-pdf';
import { rulesWithRequests } from './attendance.service';

const D = Date.parse('2026-12-25T00:00:00+05:30');
const at = (h: number, m = 0) => D + (h * 60 + m) * 60_000;
const W = { workingDay: true, dayStart: D, dayEnd: D + 86_400_000, start: at(9, 30), grace: at(9, 45), end: at(18, 30), shortExitMin: 5, halfDayMin: 240, fullDayMin: 480 };
const visit = (from: number, to: number | null, site = 'Office') => ({ enter: from, exit: to, site, enterFix: null, exitFix: null });

describe('holidays', () => {
  it('nobody at work on a holiday: a day off with no overtime', () => {
    const r = attendanceOf([], { ...W, workingDay: false, holiday: true }, at(23));
    expect(r).toMatchObject({ status: 'DAY_OFF', overtimeMin: 0 });
  });

  it('work on a holiday is all overtime; on an ordinary weekly off it stays as before', () => {
    const v = [visit(at(10), at(14))];
    expect(attendanceOf(v, { ...W, workingDay: false, holiday: true }, at(23))).toMatchObject({ status: 'DAY_OFF', workedMin: 240, overtimeMin: 240 });
    expect(attendanceOf(v, { ...W, workingDay: false }, at(23))).toMatchObject({ status: 'DAY_OFF', overtimeMin: 0 });
    expect(attendanceOf(v, { ...W, workingDay: false, holiday: true, overtimeOn: false }, at(23)).overtimeMin).toBe(0);
  });

  it('validates a holiday', () => {
    expect(holidayError({ day: '2026-01-14', name: 'Pongal' })).toBeNull();
    expect(holidayError({ day: '14-01-2026', name: 'Pongal' })).toBe('Choose the date');
    expect(holidayError({ day: '2026-01-14', name: ' ' })).toBe('Give the holiday a name');
  });
});

describe('on duty, tour, corrections', () => {
  it('an on-duty span counts as worked time (merged with the site visit)', () => {
    const v = [visit(at(9, 30), at(12)), visit(at(12), at(15), 'On duty'), visit(at(15), at(18, 30))];
    const r = attendanceOf(v, W, at(23));
    expect(r).toMatchObject({ status: 'PRESENT', halfDay: false, workedMin: 540 });
    expect(r.outings).toHaveLength(0);
  });

  it('a tour day earns no overtime', () => {
    const rules = { startMin: 570, endMin: 1110, halfDayMin: 240, fullDayMin: 480, overtimeOn: true };
    expect(rulesWithRequests(rules, [{ kind: 'TOUR', leaveTypeId: null, half: null, fromMin: null, toMin: null, fromDay: '2026-12-25', toDay: '2026-12-26' }]).rules.overtimeOn).toBe(false);
  });

  it('policy: corrections a month 0–31', () => {
    expect(requestPolicyError({ ...DEFAULT_REQUEST_POLICY, correctionMaxPerMonth: 40 })).toBe('Corrections a month must be 0–31');
    expect(requestPolicyError({ ...DEFAULT_REQUEST_POLICY, correctionMaxPerMonth: undefined })).toBeNull();
  });
});

describe('notices and app versions', () => {
  const n = { title: 'Office closed', body: 'Closed Friday for Pongal.', audience: 'ALL' as const, branchIds: [], objectIds: [], startsAt: '2026-12-25T09:00:00Z', endsAt: null };
  it('validates a notice', () => {
    expect(noticeError(n)).toBeNull();
    expect(noticeError({ ...n, title: '' })).toBe('Write a title');
    expect(noticeError({ ...n, audience: 'BRANCHES' })).toBe('Choose at least one branch');
    expect(noticeError({ ...n, endsAt: '2026-12-24T09:00:00Z' })).toBe('The end must be after the start');
  });

  it('compares versions by number, not text', () => {
    expect(compareVersions('1.9.0', '1.10.0')).toBe(-1);
    expect(compareVersions('1.9', '1.9.0')).toBe(0);
    expect(compareVersions('2.0.0', '1.99.9')).toBe(1);
  });
});

describe('month PDF day labels', () => {
  const d = { day: '2026-12-25', status: 'DAY_OFF' as const, halfDay: false, workedMin: 0, lateMin: 0 };
  it('names holidays, leave and extras', () => {
    expect(dayLabel({ ...d, holiday: 'Christmas' })).toBe('Holiday: Christmas');
    expect(dayLabel({ ...d, leave: 'Casual leave' })).toBe('Casual leave');
    expect(dayLabel({ ...d, status: 'PRESENT', wfh: true })).toBe('Present · work from home');
  });
});
