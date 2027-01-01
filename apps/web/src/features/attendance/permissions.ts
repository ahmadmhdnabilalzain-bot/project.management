/** The catalogue's codes for what these screens offer; the server decides either way. */
export const ATTENDANCE_PERMISSIONS = {
  /** Counts by company, for every party. */
  headcount: 'attendance_headcount:view',
  /** Names, for the company that holds the workers. */
  events: 'attendance_event:view',
} as const;
