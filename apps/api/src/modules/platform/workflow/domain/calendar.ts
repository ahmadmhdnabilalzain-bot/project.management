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
}
