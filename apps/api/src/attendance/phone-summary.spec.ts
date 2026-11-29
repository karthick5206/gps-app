import { phoneAttention, type PhoneAttendanceDto } from '@veetracer/shared';

const base: PhoneAttendanceDto = {
  enabled: true,
  firstIn: '2026-11-29T03:42:00.000Z',
  state: 'OUT',
  site: 'Guindy office',
  outings: [],
  selfieNeeded: false,
  selfieAt: null,
  shiftStartMin: 540,
  shiftEndMin: 1080,
  lastOut: '2026-11-29T12:35:00.000Z',
  workedMin: 492,
};
const clock = (nowMin: number) => ({ nowMin, hhmm: (iso: string) => (iso === base.firstIn ? '09:12' : '18:05') });

describe('phoneAttention evening summary', () => {
  it('after the shift end, once left for the day', () => {
    expect(phoneAttention(base, '2026-11-29', clock(1090))).toEqual({
      id: 'summary:2026-11-29',
      title: 'Today: 8 h 12 m worked',
      text: 'In 09:12 · out 18:05. Have a good evening.',
    });
  });
  it('not before the shift end (a lunch exit is not the end of the day)', () => {
    expect(phoneAttention(base, '2026-11-29', clock(780))).toBeNull();
  });
  it('not while inside, without a check-in, or for night shifts', () => {
    expect(phoneAttention({ ...base, state: 'INSIDE' }, '2026-11-29', clock(1090))).toBeNull();
    expect(phoneAttention({ ...base, firstIn: null }, '2026-11-29', clock(1090))).toBeNull();
    expect(phoneAttention({ ...base, shiftStartMin: 1320, shiftEndMin: 360 }, '2026-11-29', clock(1090))).toBeNull();
  });
  it('selfie and outing questions still come first; no clock = no summary (older callers)', () => {
    expect(phoneAttention({ ...base, selfieNeeded: true }, '2026-11-29', clock(1090))?.id).toBe('selfie:2026-11-29');
    expect(phoneAttention({ ...base, outings: [{ leftAt: '2026-11-29T08:00:00.000Z', returnedAt: null, minutes: 20, site: null }] }, '2026-11-29', clock(1090))?.id).toBe('outing:2026-11-29T08:00:00.000Z');
    expect(phoneAttention(base, '2026-11-29')).toBeNull();
  });
});
