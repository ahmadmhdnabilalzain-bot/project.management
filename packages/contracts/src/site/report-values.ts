/** The values of the daily site report (design 03 section 2.4), shared with its tables. */
export const DSR_STATUSES = ['draft', 'submitted', 'returned', 'countersigned', 'locked'] as const;
export const DSR_SECTION_STATUSES = ['draft', 'submitted', 'returned', 'not_reporting'] as const;
export const DSR_SITE_STATUSES = ['working', 'partial', 'stopped'] as const;
export const DSR_WEATHER_BASES = ['provider', 'manual'] as const;
/** `attendance`: counted from the roster and the day's gate events. `typed`: a person's numbers. */
export const DSR_MANPOWER_SOURCES = ['attendance', 'typed'] as const;
export type DsrManpowerSource = (typeof DSR_MANPOWER_SOURCES)[number];
export const MAX_DSR_TEXT_LENGTH = 4000;

/** The kinds of machine, owned by design 06 section 4.3; R1 has the list without the module (A-3). */
export const PLANT_CATEGORIES = [
  'tower_crane',
  'mobile_crane',
  'crawler_crane',
  'hoist',
  'mewp',
  'forklift',
  'excavator',
  'loader',
  'truck',
  'pressure_vessel',
  'scaffold',
  'generator',
  'vehicle',
  'other',
] as const;

export const DSR_EQUIPMENT_STATUSES = ['working', 'idle', 'breakdown', 'standby'] as const;

/** Most machines one line counts. */
export const MAX_DSR_EQUIPMENT_QUANTITY = 1_000;

export const HOURS_OVER_DAY = 'a machine has at most 24 hours in a day';

/** In tenths, so that sums of one-decimal hours compare exactly. */
export const isWithinDay = (line: {
  quantity: number;
  hoursWorking: number;
  hoursIdle: number;
  hoursBreakdown: number;
}): boolean =>
  Math.round((line.hoursWorking + line.hoursIdle + line.hoursBreakdown) * 10) <=
  line.quantity * 240;
