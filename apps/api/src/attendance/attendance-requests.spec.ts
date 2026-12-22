import { attendanceOf, DEFAULT_REQUEST_POLICY, halfShift, leaveYearOf, requestDaysLabel, requestPolicyError, shiftWithPermissions, workingDaysIn } from '@veetracer/shared';
import { policyOf, rulesWithRequests } from './attendance.service';

const D = Date.parse('2026-12-22T00:00:00+05:30');
const at = (h: number, m = 0) => D + (h * 60 + m) * 60_000;
const W = { workingDay: true, dayStart: D, dayEnd: D + 86_400_000, start: at(9, 30), grace: at(9, 45), end: at(18, 30), shortExitMin: 5, halfDayMin: 240, fullDayMin: 480 };
const site = 'Office';
const RULES = { startMin: 570, endMin: 1110, halfDayMin: 240, fullDayMin: 480, overtimeOn: true };
const req = (p: Partial<{ kind: string; half: string | null; fromMin: number | null; toMin: number | null; leaveTypeId: string | null }>) => ({ kind: 'LEAVE', leaveTypeId: 'CL', half: null, fromMin: null, toMin: null, fromDay: '2026-12-22', toDay: '2026-12-22', ...p });

describe('leave year and working days', () => {
  it('calendar year and April–March year', () => {
    expect(leaveYearOf('2026-12-22', 1)).toEqual({ from: '2026-01-01', to: '2026-12-31', label: '2026' });
    expect(leaveYearOf('2026-12-22', 4)).toEqual({ from: '2026-04-01', to: '2027-03-31', label: '2026-27' });
    expect(leaveYearOf('2027-02-10', 4)).toEqual({ from: '2026-04-01', to: '2027-03-31', label: '2026-27' });
  });

  it('counts only the shift’s working days; a half day is 0.5', () => {
    const monSat = [1, 2, 3, 4, 5, 6];
    expect(workingDaysIn('2026-12-21', '2026-12-27', monSat)).toBe(6); // Mon–Sun
    expect(workingDaysIn('2026-12-27', '2026-12-27', monSat)).toBe(0); // Sunday
    expect(workingDaysIn('2026-12-22', '2026-12-22', monSat, 'FIRST')).toBe(0.5);
    expect(workingDaysIn('2026-12-23', '2026-12-22', monSat)).toBe(0);
  });

  it('labels a request’s days', () => {
    expect(requestDaysLabel('2026-12-23', '2026-12-23')).toBe('23 Dec');
    expect(requestDaysLabel('2026-12-23', '2026-12-24')).toBe('23–24 Dec');
    expect(requestDaysLabel('2026-12-30', '2027-01-02')).toBe('30 Dec – 2 Jan');
  });
});

describe('policy', () => {
  it('the defaults are valid; stored partial policies get the defaults', () => {
    expect(requestPolicyError(DEFAULT_REQUEST_POLICY)).toBeNull();
    expect(policyOf({ wfhOn: false })).toMatchObject({ wfhOn: false, permissionMaxMin: 120, leaveTypes: DEFAULT_REQUEST_POLICY.leaveTypes });
    expect(policyOf(null).leaveTypes.filter((t) => t.active).map((t) => t.code)).toEqual(['CL', 'SL', 'EL', 'CO', 'LOP']);
  });

  it('rejects duplicate names, bad days and no active type', () => {
    const t = DEFAULT_REQUEST_POLICY.leaveTypes;
    expect(requestPolicyError({ ...DEFAULT_REQUEST_POLICY, leaveTypes: [t[0], { ...t[1], name: 'casual LEAVE' }] })).toMatch(/different/);
    expect(requestPolicyError({ ...DEFAULT_REQUEST_POLICY, leaveTypes: [{ ...t[0], daysPerYear: 1.3 }] })).toMatch(/Days a year/);
    expect(requestPolicyError({ ...DEFAULT_REQUEST_POLICY, leaveTypes: t.map((x) => ({ ...x, active: false })) })).toMatch(/at least one/);
    expect(requestPolicyError({ ...DEFAULT_REQUEST_POLICY, leaveOn: false, leaveTypes: t.map((x) => ({ ...x, active: false })) })).toBeNull();
  });
});

describe('shift changes from approved requests', () => {
  it('half day of leave keeps half the shift and half the hours', () => {
    expect(halfShift(570, 1110, 'FIRST')).toEqual({ startMin: 840, endMin: 1110 });
    expect(halfShift(570, 1110, 'SECOND')).toEqual({ startMin: 570, endMin: 840 });
    expect(rulesWithRequests(RULES, [req({ half: 'FIRST' })]).rules).toMatchObject({ startMin: 840, endMin: 1110, fullDayMin: 240, halfDayMin: 120 });
  });

  it('permission at the start or end moves it; in the middle it is excused and the full day is shorter', () => {
    expect(shiftWithPermissions(570, 1110, [{ fromMin: 540, toMin: 660 }])).toEqual({ startMin: 660, endMin: 1110, excused: [] });
    expect(shiftWithPermissions(570, 1110, [{ fromMin: 1020, toMin: 1110 }])).toEqual({ startMin: 570, endMin: 1020, excused: [] });
    const mid = rulesWithRequests(RULES, [req({ kind: 'PERMISSION', fromMin: 720, toMin: 840 })]);
    expect(mid).toMatchObject({ excused: [{ fromMin: 720, toMin: 840 }], permissionMin: 120, rules: { startMin: 570, endMin: 1110, fullDayMin: 360 } });
  });

  it('work from home earns no overtime', () => {
    expect(rulesWithRequests(RULES, [req({ kind: 'WFH' })]).rules.overtimeOn).toBe(false);
  });
});

describe('attendanceOf with requests', () => {
  it('late arrival covered by permission is on time', () => {
    const w = { ...W, start: at(11), grace: at(11, 15) };
    expect(attendanceOf([{ enter: at(10, 55), exit: at(18, 35), site }], w, at(20))).toMatchObject({ status: 'PRESENT', lateMin: 0 });
  });

  it('time out within a permission is personal, not asked, and still a full day', () => {
    const r = attendanceOf([{ enter: at(9, 25), exit: at(12, 5), site }, { enter: at(13, 55), exit: at(18, 35), site }], { ...W, fullDayMin: 360, excused: [{ from: at(12), to: at(14) }] }, at(20));
    expect(r.outings).toMatchObject([{ kind: 'PERSONAL', auto: 'PERMISSION', note: 'Permission' }]);
    expect(r).toMatchObject({ status: 'PRESENT', halfDay: false, unexplainedMin: 0 });
  });

  it('staying out long past the permission is not excused', () => {
    const r = attendanceOf([{ enter: at(9, 25), exit: at(12), site }, { enter: at(16), exit: at(18, 35), site }], { ...W, excused: [{ from: at(12), to: at(13) }] }, at(20));
    expect(r.outings).toMatchObject([{ kind: 'UNEXPLAINED', auto: null }]);
  });

  it('work from home: the selfie is the check-in, the day runs to the shift end, gaps are not worked', () => {
    const home = [{ enter: at(9, 40), exit: at(18, 30), site: 'Work from home' }];
    expect(attendanceOf(home, { ...W, overtimeOn: false }, at(20))).toMatchObject({ status: 'PRESENT', firstIn: at(9, 40), lateMin: 0, workedMin: 530, overtimeMin: 0 });
    const gaps = [{ from: at(12), to: at(16) }];
    expect(attendanceOf(home, { ...W, overtimeOn: false }, at(20), gaps)).toMatchObject({ workedMin: 290, noSignalMin: 240, halfDay: true });
  });
});
