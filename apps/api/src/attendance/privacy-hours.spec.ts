import { isOffDuty, workWindowFor, type AttendanceSettingsDto } from '@veetracer/shared';

const settings = (over: Partial<AttendanceSettingsDto> = {}): AttendanceSettingsDto =>
  ({
    enabled: true,
    geofenceIds: [],
    objectIds: [],
    days: [1, 2, 3, 4, 5, 6],
    startMin: 9 * 60,
    endMin: 18 * 60,
    graceMin: 10,
    shifts: [],
    shortExitMin: 10,
    noSignalMin: 30,
    halfDayMin: 240,
    fullDayMin: 480,
    outReminderMin: 0,
    anyBranchObjectIds: [],
    selfieRequired: false,
    trackWorkHoursOnly: true,
    workHoursMarginMin: 60,
    ...over,
  }) as AttendanceSettingsDto;

describe('privacy hours', () => {
  it('shift ± margin, only when switched on', () => {
    expect(workWindowFor(settings(), 'p1', null)).toEqual({ days: [1, 2, 3, 4, 5, 6], startMin: 8 * 60, endMin: 19 * 60 });
    expect(workWindowFor(settings({ trackWorkHoursOnly: false }), 'p1', null)).toBeNull();
    expect(workWindowFor(settings({ enabled: false }), 'p1', null)).toBeNull();
    // A margin that covers the whole day = no limit.
    expect(workWindowFor(settings({ workHoursMarginMin: 240, startMin: 6 * 60, endMin: 22 * 60 }), 'p1', null)).toBeNull();
  });

  it('a person on a named shift gets that shift', () => {
    const s = settings({ shifts: [{ id: 's', name: 'Night', days: [1, 2, 3, 4, 5], startMin: 22 * 60, endMin: 6 * 60, branchIds: [], objectIds: ['p2'] }] as AttendanceSettingsDto['shifts'] });
    expect(workWindowFor(s, 'p2', null)).toEqual({ days: [1, 2, 3, 4, 5], startMin: 21 * 60, endMin: 7 * 60 });
  });

  it('day window: off before, after and on non-working days', () => {
    const w = { days: [1, 2, 3, 4, 5, 6], startMin: 480, endMin: 1140 };
    expect(isOffDuty(w, 1, 9 * 60)).toBe(false); // Monday 09:00
    expect(isOffDuty(w, 1, 7 * 60)).toBe(true); // Monday 07:00
    expect(isOffDuty(w, 1, 19 * 60)).toBe(true); // Monday 19:00 (end is exclusive)
    expect(isOffDuty(w, 0, 12 * 60)).toBe(true); // Sunday
    expect(isOffDuty(null, 0, 12 * 60)).toBe(false); // no limit
  });

  it('night window belongs to the day it starts on', () => {
    const w = { days: [1, 2, 3, 4, 5], startMin: 21 * 60, endMin: 7 * 60 };
    expect(isOffDuty(w, 1, 23 * 60)).toBe(false); // Monday 23:00
    expect(isOffDuty(w, 2, 3 * 60)).toBe(false); // Tuesday 03:00, Monday's shift
    expect(isOffDuty(w, 1, 3 * 60)).toBe(true); // Monday 03:00 = Sunday's shift, no shift on Sunday
    expect(isOffDuty(w, 6, 3 * 60)).toBe(false); // Saturday 03:00 = Friday's shift
    expect(isOffDuty(w, 6, 23 * 60)).toBe(true); // Saturday night: no shift
    expect(isOffDuty(w, 3, 12 * 60)).toBe(true); // midday
  });
});
