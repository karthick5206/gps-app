import { staleOpenEnd } from './attendance.service';

const v = (geofenceId: string, iso: string) => ({ geofenceId, enterTime: new Date(iso) });

describe('staleOpenEnd', () => {
  it('ends a forgotten open visit when a later visit to the same site starts', () => {
    const old = v('home', '2026-12-12T06:34:26Z');
    const all = [old, v('home', '2026-12-23T11:59:41Z'), v('home', '2026-12-23T14:31:46Z'), v('office', '2026-12-13T04:00:00Z')];
    expect(staleOpenEnd(old, all)).toBe(Date.parse('2026-12-23T11:59:41Z'));
  });
  it('keeps the newest open visit open', () => {
    const now = v('home', '2026-12-23T14:31:46Z');
    expect(staleOpenEnd(now, [v('home', '2026-12-12T06:34:26Z'), now, v('office', '2026-12-24T04:00:00Z')])).toBeNull();
  });
});
