import { attendanceOf, DEFAULT_ATTENDANCE, modeOf, NO_TRACKING_WINDOW, phoneAttention, trackingWindowFor, type AttendanceSettingsDto, type PhoneAttendanceDto } from '@veetracer/shared';

const S: AttendanceSettingsDto = { ...DEFAULT_ATTENDANCE, enabled: true, startMin: 540, endMin: 1080, days: [1, 2, 3, 4, 5, 6] };
const B = '11111111-1111-1111-1111-111111111111';
const P = '22222222-2222-2222-2222-222222222222';

describe('attendance modes', () => {
  it('a person\'s own mode wins over the branch, the branch over the company; default AUTO', () => {
    expect(modeOf(S, P, B)).toBe('AUTO');
    const s = { ...S, attendanceMode: 'OFFICE' as const, modeOverrides: [{ mode: 'FIELD' as const, branchIds: [B], objectIds: [] }, { mode: 'AUTO_PRIVATE' as const, branchIds: [], objectIds: [P] }] };
    expect(modeOf(s, P, B)).toBe('AUTO_PRIVATE');
    expect(modeOf(s, 'other', B)).toBe('FIELD');
    expect(modeOf(s, 'other', null)).toBe('OFFICE');
  });

  it('tracking window per mode', () => {
    const at = (mode: AttendanceSettingsDto['attendanceMode'], now = { punchedIn: false, leftForTheDay: false }) => trackingWindowFor({ ...S, attendanceMode: mode }, P, null, now);
    expect(at('OFFICE')).toEqual(NO_TRACKING_WINDOW);
    expect(at('FIELD')).toEqual(NO_TRACKING_WINDOW);
    expect(at('FIELD', { punchedIn: true, leftForTheDay: false })).toBeNull();
    expect(at('AUTO_PRIVATE')).toEqual({ days: [1, 2, 3, 4, 5, 6], startMin: 480, endMin: 1140 });
    expect(at('AUTO_PRIVATE', { punchedIn: false, leftForTheDay: true })).toEqual(NO_TRACKING_WINDOW);
    expect(at('AUTO')).toBeNull(); // privacy hours off: as before
    expect(trackingWindowFor({ ...S, attendanceMode: 'OFFICE', enabled: false }, P, null, { punchedIn: false, leftForTheDay: false })).toBeNull();
  });

  it('reminds a checked-in Office / Field person once at the shift end', () => {
    const a = { enabled: true, firstIn: 'x', state: null, site: null, outings: [], selfieNeeded: false, shiftStartMin: 540, shiftEndMin: 1080, punchedIn: true, mode: 'OFFICE' } as unknown as PhoneAttendanceDto;
    const clock = { nowMin: 1085, hhmm: () => '' };
    expect(phoneAttention(a, '2026-12-26', clock)?.id).toBe('checkout:2026-12-26');
    expect(phoneAttention({ ...a, mode: 'AUTO' }, '2026-12-26', clock)).toBeNull();
    expect(phoneAttention(a, '2026-12-26', { ...clock, nowMin: 1000 })).toBeNull();
  });
});

describe('overtime needs approval', () => {
  const D = Date.parse('2026-12-26T00:00:00+05:30');
  const t = (h: number, m = 0) => D + (h * 60 + m) * 60_000;
  const W = { workingDay: true, dayStart: D, dayEnd: D + 86_400_000, start: t(9), grace: t(9, 15), end: t(18), shortExitMin: 5, halfDayMin: 240, fullDayMin: 480 };
  const day = [{ enter: t(9), exit: t(20), site: 'Office' }];

  it('without approval the overtime is held, not counted', () => {
    expect(attendanceOf(day, W, t(23))).toMatchObject({ overtimeMin: 120, overtimeHeld: null });
    const r = attendanceOf(day, { ...W, overtimeApproval: true }, t(23));
    expect(r.overtimeMin).toBe(0);
    expect(r.overtimeHeld).toEqual({ from: t(18), to: t(20), minutes: 120 });
    expect(r.workedMin).toBe(660); // the time still counts as worked
  });

  it('an approved on duty after the shift counts as overtime', () => {
    const r = attendanceOf(day, { ...W, overtimeApproval: true, earlyApproved: [{ from: t(18), to: t(20) }] }, t(23));
    expect(r).toMatchObject({ overtimeMin: 120, overtimeHeld: null });
  });
});

describe('Check Out tap', () => {
  const D = Date.parse('2026-12-27T00:00:00+05:30');
  const t = (h: number, m = 0) => D + (h * 60 + m) * 60_000;
  const W = { workingDay: true, dayStart: D, dayEnd: D + 86_400_000, start: t(9), grace: t(9, 15), end: t(18), shortExitMin: 5, halfDayMin: 240, fullDayMin: 480 };
  it('a break and going home by Check Out are not questioned; going home early is still "left early"', () => {
    const day = [
      { enter: t(9, 23), exit: t(10, 59), site: 'My house', checkedOut: true },
      { enter: t(12, 30), exit: t(17, 17), site: 'My house', checkedOut: true },
    ];
    const r = attendanceOf(day, W, t(19));
    expect(r.outings.map((o) => [o.kind, o.auto])).toEqual([
      ['PERSONAL', 'CHECKED_OUT'],
      ['PERSONAL', 'CHECKED_OUT'],
    ]);
    expect(r.unexplainedMin).toBe(0);
    expect(r.earlyMin).toBe(43);
  });
  it('a site exit without a Check Out is still questioned', () => {
    const r = attendanceOf([{ enter: t(9), exit: t(17), site: 'Office' }], W, t(19));
    expect(r.outings[0]).toMatchObject({ kind: 'UNEXPLAINED', auto: null });
  });
});
