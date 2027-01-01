export const FILE_LIMITS = {
  bytes: 20 * 1024 * 1024,
  /** Rows of one XER file, or elements of one XML file. */
  rows: 400_000,
  columns: 300,
  depth: 40,
  text: 400,
  faults: 100,
  activities: 20_000,
  links: 60_000,
  calendarDates: 4000,
} as const;
