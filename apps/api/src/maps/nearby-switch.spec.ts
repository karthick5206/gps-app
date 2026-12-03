import { nearbyEnabled } from '@veetracer/shared';
import { companyFeatures, withFeatures } from '../common/company-features';
import { assertNearby } from './maps.controller';

describe('Nearby on / off (Super Admin add-on + company switch)', () => {
  it('the add-on is on for every company unless the Super Admin switched it off', () => {
    expect(companyFeatures({ settings: null })).toEqual(['nearby']);
    expect(companyFeatures({ settings: { features: ['etms'] } })).toEqual(['etms', 'nearby']);
    expect(companyFeatures({ settings: { features: ['etms'], featuresOff: ['nearby'] } })).toEqual(['etms']);
    expect(companyFeatures({ settings: { featuresOff: ['nearby'] }, isPlatform: true })).toContain('nearby');
  });

  it('the Super Admin form writes the switched-off default add-ons to featuresOff', () => {
    expect(withFeatures({}, ['visitLog'])).toEqual({ features: ['visitLog'], featuresOff: ['nearby'] });
    expect(withFeatures({ x: 1 }, ['nearby'])).toEqual({ x: 1, features: ['nearby'], featuresOff: [] });
    expect(companyFeatures({ settings: withFeatures({}, ['visitLog']) })).toEqual(['visitLog']);
    expect(companyFeatures({ settings: withFeatures({}, ['nearby']) })).toEqual(['nearby']);
  });

  it('shows only when both the add-on and the company switch are on', () => {
    expect(nearbyEnabled({ features: ['nearby'], photoFeatures: { nearby: true } })).toBe(true);
    expect(nearbyEnabled({ features: ['nearby'] })).toBe(true);
    expect(nearbyEnabled({ features: ['nearby'], photoFeatures: { nearby: false } })).toBe(false);
    expect(nearbyEnabled({ features: [], photoFeatures: { nearby: true } })).toBe(false);
  });

  it('the server refuses the Nearby calls while either is off', () => {
    expect(() => assertNearby({ features: ['nearby'], switches: ['nearby'] })).not.toThrow();
    expect(() => assertNearby({ features: [], switches: ['nearby'] })).toThrow('Nearby is switched off for this account.');
    expect(() => assertNearby({ features: ['nearby'], switches: [] })).toThrow('Nearby is switched off for this account.');
  });
});
