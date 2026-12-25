import { attendanceOf } from '@veetracer/shared';

// Shift 9:00–18:00, staff arrives 7:00 and leaves 16:00.
const D = Date.parse('2026-12-26T00:00:00+05:30');
const at = (h: number, m = 0) => D + (h * 60 + m) * 60_000;
const W = { workingDay: true, dayStart: D, dayEnd: D + 86_400_000, start: at(9), grace: at(9, 15), end: at(18), shortExitMin: 5, halfDayMin: 240, fullDayMin: 480 };
const day = [{ enter: at(7), exit: at(16), site: 'Office' }];

describe('work before the shift', () => {
  it('COUNT (default, and days saved before): early time is worked, as before', () => {
    expect(attendanceOf(day, W, at(20))).toMatchObject({ firstIn: at(7), workedMin: 540, halfDay: false, earlyMin: 120, earlyStart: null });
    expect(attendanceOf(day, { ...W, earlyWork: 'COUNT', earlyFrom: at(8, 45) }, at(20))).toMatchObject({ workedMin: 540, earlyStart: null });
  });

  it('APPROVAL: time before start − grace is held back, so leaving early is no longer a full day', () => {
    const r = attendanceOf(day, { ...W, earlyWork: 'APPROVAL', earlyFrom: at(8, 45) }, at(20));
    expect(r).toMatchObject({ firstIn: at(7), lateMin: 0, workedMin: 435, halfDay: true, earlyMin: 120 });
    expect(r.earlyStart).toEqual({ from: at(7), to: at(8, 45), minutes: 105 });
  });

  it('an approved on duty covering the early time counts it again', () => {
    const r = attendanceOf(day, { ...W, earlyWork: 'APPROVAL', earlyFrom: at(8, 45), earlyApproved: [{ from: at(7), to: at(8, 45) }] }, at(20));
    expect(r).toMatchObject({ workedMin: 540, earlyStart: null });
  });

  it('part approved: only the rest is held back', () => {
    const r = attendanceOf(day, { ...W, earlyWork: 'NONE', earlyFrom: at(8, 45), earlyApproved: [{ from: at(8), to: at(8, 45) }] }, at(20));
    expect(r.earlyStart).toEqual({ from: at(7), to: at(8), minutes: 60 });
    expect(r.workedMin).toBe(480);
  });

  it('arriving within the grace is never held back', () => {
    const r = attendanceOf([{ enter: at(8, 50), exit: at(18), site: 'Office' }], { ...W, earlyWork: 'APPROVAL', earlyFrom: at(8, 45) }, at(20));
    expect(r).toMatchObject({ workedMin: 550, earlyStart: null });
  });

  it('a holiday or day off is not affected (all work there is overtime)', () => {
    const r = attendanceOf(day, { ...W, workingDay: false, holiday: true, earlyWork: 'APPROVAL', earlyFrom: at(8, 45) }, at(20));
    expect(r).toMatchObject({ status: 'DAY_OFF', workedMin: 540, earlyStart: null });
  });
});
