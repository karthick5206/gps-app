import { ALERT_TYPES, DEFAULT_FUEL_PRICE_PER_L, type ReportOptions, type ReportType, type TripPerformanceGroupBy } from '@veetracer/shared';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { MultiSelect } from '@/components/ui/multi-select';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const ALERT_OPTIONS = ALERT_TYPES.map((t) => ({ value: t.code, label: t.label, description: t.category }));

/** Trip performance rows: one per route, driver or vehicle. */
export const GROUP_BY_OPTIONS: { value: TripPerformanceGroupBy; label: string }[] = [
  { value: 'ROUTE', label: 'Per route' },
  { value: 'DRIVER', label: 'Per driver' },
  { value: 'VEHICLE', label: 'Per vehicle' },
];

/** Defaults shown in the inputs; the API applies the same values when an option is omitted. */
export const OPTION_DEFAULTS = { haltMin: 30, drivingMin: 240, breakMin: 15, minOverspeedSec: 10, inactiveAfterMin: 1440, groupBy: 'ROUTE' } as const;

/** Options relevant to a report type (others are dropped from the request). */
export function optionsFor(type: ReportType, o: ReportOptions): ReportOptions | undefined {
  switch (type) {
    case 'HALT':
      return { minDurationMin: o.minDurationMin ?? OPTION_DEFAULTS.haltMin };
    case 'STOPS':
    case 'IDLE':
    case 'VISIT_LOG':
      return o.minDurationMin ? { minDurationMin: o.minDurationMin } : undefined;
    case 'TRAVEL_CLAIM':
      return o.ratePerKm ? { ratePerKm: o.ratePerKm } : undefined;
    case 'ALERTS':
    case 'EVENT_SUMMARY':
    case 'TRIP_SAFETY':
      return o.alertTypes?.length ? { alertTypes: o.alertTypes } : undefined;
    case 'CONTINUOUS_DRIVING':
      return { drivingMin: o.drivingMin ?? OPTION_DEFAULTS.drivingMin, breakMin: o.breakMin ?? OPTION_DEFAULTS.breakMin };
    case 'OVERSPEED':
      return { minOverspeedSec: o.minOverspeedSec ?? OPTION_DEFAULTS.minOverspeedSec };
    case 'DEVICE_STATUS':
      return { inactiveAfterMin: o.inactiveAfterMin ?? OPTION_DEFAULTS.inactiveAfterMin };
    case 'TRIP_PERFORMANCE':
      return { groupBy: o.groupBy ?? OPTION_DEFAULTS.groupBy };
    case 'IDLE_COST': {
      const r: ReportOptions = {};
      if (o.fuelPricePerL) r.fuelPricePerL = o.fuelPricePerL;
      if (o.idleLitresPerHour) r.idleLitresPerHour = o.idleLitresPerHour;
      return Object.keys(r).length ? r : undefined;
    }
    default:
      return undefined;
  }
}

function NumberField({
  id,
  label,
  hint,
  value,
  fallback,
  min,
  max,
  decimals = 0,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: number | undefined;
  fallback: number | undefined;
  min: number;
  max: number;
  /** Decimal places kept (default whole numbers). */
  decimals?: number;
  onChange: (v: number | undefined) => void;
}) {
  const { t } = useTranslation();
  return (
    <Field label={label} htmlFor={id} hint={hint} className="sm:w-48">
      <Input
        id={id}
        type="number"
        inputMode={decimals ? 'decimal' : 'numeric'}
        step={decimals ? 1 / 10 ** decimals : 1}
        min={min}
        max={max}
        placeholder={fallback === undefined ? t('Any') : String(fallback)}
        value={value ?? ''}
        onChange={(e) => {
          const n = e.target.value === '' ? undefined : Math.round(Number(e.target.value) * 10 ** decimals) / 10 ** decimals;
          onChange(n === undefined || !Number.isFinite(n) ? undefined : Math.min(max, Math.max(min, n)));
        }}
      />
    </Field>
  );
}

/** Extra inputs for the selected report type; renders nothing for types without options. */
export function ReportOptionsFields({ type, value, onChange, idPrefix = 'r' }: { type: ReportType; value: ReportOptions; onChange: (v: ReportOptions) => void; idPrefix?: string }) {
  const { t } = useTranslation();
  const alertOptions = useMemo(() => ALERT_OPTIONS.map((o) => ({ ...o, label: t(o.label), description: t(o.description) })), [t]);
  const set = (patch: Partial<ReportOptions>) => onChange({ ...value, ...patch });
  switch (type) {
    case 'TRAVEL_CLAIM':
      return (
        <NumberField id={`${idPrefix}-rate-km`} label={t('Rate per km (₹)')} hint={t('Travel allowance per km; empty = km only')} value={value.ratePerKm} fallback={undefined} min={0} max={1000} decimals={2} onChange={(ratePerKm) => set({ ratePerKm })} />
      );
    case 'HALT':
    case 'STOPS':
    case 'IDLE':
    case 'VISIT_LOG':
      return (
        <NumberField
          id={`${idPrefix}-min-duration`}
          label={t('Minimum duration (min)')}
          hint={type === 'HALT' ? t('Parked at least this long') : type === 'VISIT_LOG' ? t('Default 10 minutes') : t('Leave empty for all stops')}
          value={value.minDurationMin}
          fallback={type === 'HALT' ? OPTION_DEFAULTS.haltMin : undefined}
          min={1}
          max={10_080}
          onChange={(minDurationMin) => set({ minDurationMin })}
        />
      );
    case 'ALERTS':
    case 'EVENT_SUMMARY':
    case 'TRIP_SAFETY':
      return (
        <Field label={t('Event types')} className="sm:w-80">
          <MultiSelect value={value.alertTypes ?? []} onChange={(alertTypes) => set({ alertTypes })} options={alertOptions} placeholder={t('All event types')} />
        </Field>
      );
    case 'CONTINUOUS_DRIVING':
      return (
        <div className="flex flex-col gap-3 sm:flex-row">
          <NumberField id={`${idPrefix}-driving`} label={t('Driving limit (min)')} hint={t('Report stretches at least this long')} value={value.drivingMin} fallback={OPTION_DEFAULTS.drivingMin} min={30} max={1440} onChange={(drivingMin) => set({ drivingMin })} />
          <NumberField id={`${idPrefix}-break`} label={t('Required break (min)')} hint={t('A stop this long resets driving')} value={value.breakMin} fallback={OPTION_DEFAULTS.breakMin} min={1} max={240} onChange={(breakMin) => set({ breakMin })} />
        </div>
      );
    case 'OVERSPEED':
      return (
        <NumberField
          id={`${idPrefix}-overspeed`}
          label={t('Ignore shorter than (s)')}
          hint={t('Skip brief spikes above the limit')}
          value={value.minOverspeedSec}
          fallback={OPTION_DEFAULTS.minOverspeedSec}
          min={0}
          max={3600}
          onChange={(minOverspeedSec) => set({ minOverspeedSec })}
        />
      );
    case 'DEVICE_STATUS':
      return (
        <NumberField
          id={`${idPrefix}-inactive`}
          label={t('Inactive after (min)')}
          hint={t('No data for this long = inactive')}
          value={value.inactiveAfterMin}
          fallback={OPTION_DEFAULTS.inactiveAfterMin}
          min={5}
          max={43_200}
          onChange={(inactiveAfterMin) => set({ inactiveAfterMin })}
        />
      );
    case 'IDLE_COST':
      return (
        <div className="flex flex-col gap-3 sm:flex-row">
          <NumberField id={`${idPrefix}-fuel-price`} label={t('Fuel price (₹ / L)')} hint={t('For vehicles without a fuel bill in the last 120 days')} value={value.fuelPricePerL} fallback={DEFAULT_FUEL_PRICE_PER_L} min={1} max={1000} decimals={2} onChange={(fuelPricePerL) => set({ fuelPricePerL })} />
          <NumberField id={`${idPrefix}-idle-lph`} label={t('Litres per hour idling')} hint={t('Empty = by vehicle type (car 0.8, truck / bus 2.5)')} value={value.idleLitresPerHour} fallback={undefined} min={0.05} max={20} decimals={2} onChange={(idleLitresPerHour) => set({ idleLitresPerHour })} />
        </div>
      );
    case 'TRIP_PERFORMANCE':
      return (
        <Field label={t('Group by')} htmlFor={`${idPrefix}-group-by`} className="sm:w-48">
          <Select value={value.groupBy ?? OPTION_DEFAULTS.groupBy} onValueChange={(v) => set({ groupBy: v as TripPerformanceGroupBy })}>
            <SelectTrigger id={`${idPrefix}-group-by`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {GROUP_BY_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {t(o.label)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      );
    default:
      return null;
  }
}
