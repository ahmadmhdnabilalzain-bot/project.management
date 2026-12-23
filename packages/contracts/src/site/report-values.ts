/** The values of the daily site report (design 03 section 2.4), shared with its tables. */
export const DSR_STATUSES = ['draft', 'submitted', 'returned', 'countersigned', 'locked'] as const;
export const DSR_SECTION_STATUSES = ['draft', 'submitted', 'returned', 'not_reporting'] as const;
export const DSR_SITE_STATUSES = ['working', 'partial', 'stopped'] as const;
export const DSR_WEATHER_BASES = ['provider', 'manual'] as const;
/** `attendance`: counted from the roster and the day's gate events. `typed`: a person's numbers. */
export const DSR_MANPOWER_SOURCES = ['attendance', 'typed'] as const;
export type DsrManpowerSource = (typeof DSR_MANPOWER_SOURCES)[number];
export const MAX_DSR_TEXT_LENGTH = 4000;
