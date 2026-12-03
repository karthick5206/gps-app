/**
 * GPS signal from the number of satellites in use (what trackers report). A 3D fix needs at least 4; open sky usually
 * gives 8–12. Bands: 0 = No fix, 1–4 Weak, 5–7 Good, 8+ Strong.
 */
export type SatelliteStrength = 'NONE' | 'WEAK' | 'GOOD' | 'STRONG';

export const SATELLITE_STRENGTH_LABELS: Record<SatelliteStrength, string> = { NONE: 'No fix', WEAK: 'Weak', GOOD: 'Good', STRONG: 'Strong' };

export function satelliteStrength(satellites: number | null | undefined): SatelliteStrength | null {
  if (satellites === null || satellites === undefined || !Number.isFinite(satellites) || satellites < 0) return null;
  if (satellites === 0) return 'NONE';
  if (satellites <= 4) return 'WEAK';
  if (satellites <= 7) return 'GOOD';
  return 'STRONG';
}
