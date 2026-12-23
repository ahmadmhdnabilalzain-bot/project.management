/**
 * What a timer's row may say about its last failure: a closed list, so the row can never carry a
 * message or data. The finer code goes to the alert and the log, not to the database.
 */
export const TIMER_ERROR_CODES = [
  'NO_ACCESS',
  'INSTANCE_BUSY',
  'DATABASE_ERROR',
  'UNEXPECTED',
  /** Never counted: the timer waits a quarter of an hour and tries again. */
  'MODULE_DISABLED',
] as const;
export type TimerErrorCode = (typeof TIMER_ERROR_CODES)[number];
