import type { LiveObject } from '@veetracer/shared';
import { EMPTY_TRACK_STATE, type TrackState } from '../tracking/position-filter';

/** The last imported point: lat / lng and its fix time (epoch ms). */
export interface SeedPoint {
  lat: number;
  lng: number;
  fixTime: number;
}

/**
 * Imported old history goes straight into Position and never passes the processor. A vehicle whose tracker has had
 * no GPS fix since it moved to VeeTrax therefore has no position on the live map (live lat / lng null, track lastValid
 * null) and no icon (TN 10 BR 1607, 5 Dec 2026). Given the processor's track state and the live object (either may be
 * missing), returns what to write so it shows at the last imported point; null where nothing should change.
 * Never replaces a real position. A missing track state is created, so the first packet without a fix uses the point.
 */
export function seedFromImport(
  track: TrackState | null,
  live: LiveObject | null,
  point: SeedPoint,
): { track: TrackState | null; live: LiveObject | null } {
  const t = track ?? EMPTY_TRACK_STATE;
  return {
    track: t.lastValid ? null : { ...t, lastValid: { lat: point.lat, lng: point.lng, fixTime: point.fixTime } },
    live: live && (live.lat == null || live.lng == null) ? { ...live, lat: point.lat, lng: point.lng } : null,
  };
}
