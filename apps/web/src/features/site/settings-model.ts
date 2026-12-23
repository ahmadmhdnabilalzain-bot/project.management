import type { SiteSettingsResponse, UpdateSiteSettingsRequest } from '@pm/contracts';

export const TIME_FIELDS = ['submitDueTime', 'overdueAlertTime'] as const;
/** Each whole number with the most the contract takes. */
export const REPORT_NUMBERS = {
  reviewWorkingDays: 30,
  countersignWorkingDays: 30,
  lockWorkingDays: 30,
  backfillWorkingDays: 30,
} as const;
export const RECORD_NUMBERS = {
  geofenceBufferM: 5_000,
  timeSkewMinutes: 120,
  maxStationDistanceM: 200_000,
} as const;
const NUMBERS = { ...REPORT_NUMBERS, ...RECORD_NUMBERS };
export type NumberField = keyof typeof NUMBERS;
export type TimeField = (typeof TIME_FIELDS)[number];

export type Values = Readonly<Record<NumberField | TimeField, string>> & {
  readonly dsrGranularity: SiteSettingsResponse['dsrGranularity'];
  readonly weatherStationId: string;
  readonly requiredReporterOrgIds: readonly string[];
};
export type ErrorKey = 'required' | 'number' | 'alertOrder' | 'countersignOrder' | 'lockOrder';
export type Errors = Partial<Record<keyof Values, ErrorKey>>;

export const valuesOf = (settings: SiteSettingsResponse): Values => ({
  submitDueTime: settings.submitDueTime,
  overdueAlertTime: settings.overdueAlertTime,
  ...(Object.fromEntries(
    Object.keys(NUMBERS).map((key) => [key, String(settings[key as NumberField])]),
  ) as Record<NumberField, string>),
  dsrGranularity: settings.dsrGranularity,
  weatherStationId: settings.weatherStationId ?? '',
  requiredReporterOrgIds: settings.requiredReporterOrgIds,
});

/** The server's rules, said beside the field before anything is sent. */
export function check(values: Values): Errors {
  const errors: Errors = {};
  for (const field of TIME_FIELDS) {
    if (values[field] === '') errors[field] = 'required';
  }
  for (const [field, max] of Object.entries(NUMBERS) as [NumberField, number][]) {
    const number = Number(values[field]);
    if (values[field] === '' || !Number.isInteger(number) || number < 0 || number > max) {
      errors[field] = 'number';
    }
  }
  if (values.overdueAlertTime < values.submitDueTime) errors.overdueAlertTime = 'alertOrder';
  const days = (field: NumberField) => Number(values[field]);
  if (days('countersignWorkingDays') < days('reviewWorkingDays')) {
    errors.countersignWorkingDays = 'countersignOrder';
  }
  if (days('lockWorkingDays') < days('countersignWorkingDays')) {
    errors.lockWorkingDays = 'lockOrder';
  }
  return errors;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Only what the person changed, so that another's change to the rest is left alone. */
export function changes(values: Values, base: Values): UpdateSiteSettingsRequest {
  const changed = (Object.keys(values) as (keyof Values)[]).filter(
    (field) => !same(values[field], base[field]),
  );
  const sent = changed.map((field): [string, unknown] => {
    if (field in NUMBERS) return [field, Number(values[field])];
    if (field === 'weatherStationId') return [field, values.weatherStationId.trim() || null];
    return [field, values[field]];
  });
  return Object.fromEntries(sent);
}

/** A field the person left alone takes what was saved meanwhile. */
export function rebase(values: Values, base: Values, next: Values): Values {
  const taken: Partial<Values> = Object.fromEntries(
    (Object.keys(values) as (keyof Values)[])
      .filter((field) => same(values[field], base[field]))
      .map((field) => [field, next[field]]),
  );
  return { ...values, ...taken };
}
