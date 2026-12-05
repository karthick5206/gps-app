import type { LiveObject } from '@veetracer/shared';
import { EMPTY_TRACK_STATE } from '../tracking/position-filter';
import { seedFromImport } from './seed-live';

const point = { lat: 13.05127, lng: 80.20839, fixTime: Date.parse('2026-12-05T07:33:29Z') };
const live = (lat: number | null, lng: number | null) => ({ objectId: 'o1', lat, lng, status: 'OFF' }) as unknown as LiveObject;

describe('live position from imported history', () => {
  it('places a vehicle with no GPS fix yet at the last imported point (TN 10 BR 1607)', () => {
    const track = { ...EMPTY_TRACK_STATE, lastFixTime: 1, stoppedSince: 2 };
    const out = seedFromImport(track, live(null, null), point);
    expect(out.track).toEqual({ ...track, lastValid: point });
    expect(out.live).toMatchObject({ objectId: 'o1', lat: point.lat, lng: point.lng, status: 'OFF' });
  });

  it('never replaces a real position', () => {
    const track = { ...EMPTY_TRACK_STATE, lastValid: { lat: 12.9, lng: 80.1, fixTime: 5 } };
    expect(seedFromImport(track, live(12.9, 80.1), point)).toEqual({ track: null, live: null });
  });

  it('tracker not connected yet: creates the track state so its first packet without a fix uses the point', () => {
    const out = seedFromImport(null, null, point);
    expect(out.track).toEqual({ ...EMPTY_TRACK_STATE, lastValid: point });
    expect(out.live).toBeNull();
  });
});
