import type { Duration } from './definition.js';

/**
 * The calendar the engine asks for every due date (ADR-0014 D4, spec 01 §6.6). The engine has no
 * weekend, working-hours or holiday logic of its own: a calendar service answers, and a test
 * supplies a fixed one. The interface is synchronous because the service layer loads the calendar
 * data for the template's `calendarRef` before it calls the pure core.
 */
export interface BusinessCalendar {
  /** The moment `duration` of business time after `start`. */
  addBusinessTime(start: Date, duration: Duration): Date;
  /**
   * The end of that moment's day in the UAE, or of the next working day when it is a weekend or a
   * public holiday: for a due date people read as a day.
   */
  endOfWorkingDayFrom(moment: Date): Date;
  /**
   * The business time from `from` to `to` in the unit's own measure, as milliseconds: only working
   * days count for `working_days`. 0 when `to` is not after `from`.
   */
  businessTimeBetween(from: Date, to: Date, unit: Duration['unit']): number;
  /** The inverse: the moment `ms` of business time after `start`. A clock that stopped goes on. */
  addBusinessMs(start: Date, ms: number, unit: Duration['unit']): Date;
  /** `addBusinessMs` for a due date, which never falls on the start of a day without work. */
  dueAfterBusinessMs(start: Date, ms: number, unit: Duration['unit']): Date;
}
