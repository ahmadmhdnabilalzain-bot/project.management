export const FILE_LIMITS = {
  bytes: 20 * 1024 * 1024,
  /** Rows of one XER file. */
  rows: 400_000,
  /** Lines of one XER file, empty ones included: the writer keeps every line. */
  lines: 600_000,
  /** Elements of one XML file: about 300 MB as a tree, and more than 20 MiB of tasks hold. */
  elements: 1_500_000,
  columns: 300,
  depth: 40,
  text: 400,
  /** A duration or a lag, either way (design programme.md §3.5). */
  days: 20_000,
  faults: 100,
  activities: 20_000,
  links: 60_000,
  calendars: 200,
  /** Dated exceptions of one calendar, what it inherits included. */
  calendarDates: 4000,
  /** Days expanded from the calendars of one file, all together. */
  calendarDatesInFile: 100_000,
  /** Characters of one `clndr_data` value. */
  calendarText: 500_000,
} as const;
