import { COMPANY_FEATURES } from '@veetracer/shared';
import { companyFeatures, withFeatures } from './company-features';

describe('company add-ons', () => {
  it('reads the switched-on add-ons and ignores unknown ones', () => {
    expect(companyFeatures({ settings: { features: ['attendanceInsightsPlus', 'nope'] } })).toEqual(['attendanceInsightsPlus', 'nearby']);
    expect(companyFeatures({ settings: {} })).toEqual(['nearby']);
    expect(companyFeatures({ settings: null })).toEqual(['nearby']);
  });

  it('the platform company has every add-on', () => {
    expect(companyFeatures({ settings: {}, isPlatform: true })).toEqual([...COMPANY_FEATURES]);
  });

  it('replacing the add-ons keeps the other settings', () => {
    expect(withFeatures({ thresholds: { offlineAfterSec: 600 }, features: ['attendanceInsightsPlus'] }, [])).toEqual({ thresholds: { offlineAfterSec: 600 }, features: [], featuresOff: ['nearby'] });
  });
});
