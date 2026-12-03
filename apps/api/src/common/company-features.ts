import { COMPANY_FEATURES, DEFAULT_ON_COMPANY_FEATURES, type CompanyFeature } from '@veetracer/shared';

const listOf = (s: unknown, key: string): unknown[] | null => {
  const v = typeof s === 'object' && s !== null && !Array.isArray(s) ? (s as Record<string, unknown>)[key] : undefined;
  return Array.isArray(v) ? v : null;
};

/**
 * Add-ons switched on for a company (`settings.features`); the platform company has all of them. Default-on add-ons
 * (DEFAULT_ON_COMPANY_FEATURES) count unless listed in `settings.featuresOff`.
 */
export function companyFeatures(company: { settings: unknown; isPlatform?: boolean }): CompanyFeature[] {
  if (company.isPlatform) return [...COMPANY_FEATURES];
  const on = listOf(company.settings, 'features') ?? [];
  const off = listOf(company.settings, 'featuresOff') ?? [];
  return COMPANY_FEATURES.filter((f) => on.includes(f) || (DEFAULT_ON_COMPANY_FEATURES.includes(f) && !off.includes(f)));
}

/** `settings` with the add-ons replaced (other settings kept); default-on add-ons left out are written to featuresOff. */
export function withFeatures(settings: unknown, features: readonly string[]): Record<string, unknown> {
  const base = typeof settings === 'object' && settings !== null && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {};
  return { ...base, features: COMPANY_FEATURES.filter((f) => features.includes(f)), featuresOff: DEFAULT_ON_COMPANY_FEATURES.filter((f) => !features.includes(f)) };
}
