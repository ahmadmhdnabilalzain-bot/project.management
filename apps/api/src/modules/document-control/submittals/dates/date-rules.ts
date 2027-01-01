/** Which days a date of a submittal may be moved to (RULINGS "Dates of a submittal"). */
import { addDays, civilDate, dubaiDateOf } from '../../../../platform/calendar/civil-date.js';
import {
  workingDayFrom,
  type WorkingCalendar,
} from '../../../../platform/calendar/working-calendar.js';
import { RequestValidationError } from '../../../../platform/errors/request-validation.error.js';
import { RESUBMISSION_LIMIT_DAYS } from '../domain/resubmission-due.js';

const refused = (path: string, message: string) => new RequestValidationError([{ path, message }]);

/** A working day after today in the UAE, within the furthest a date of a submittal may lie. */
export function assertDayAllowed(
  path: string,
  given: string,
  { calendar, now }: { readonly calendar: WorkingCalendar; readonly now: Date },
): void {
  const today = dubaiDateOf(now);
  const day = civilDate(given);
  if (day <= today) throw refused(path, 'MUST_BE_AFTER_TODAY');
  if (day > addDays(today, RESUBMISSION_LIMIT_DAYS)) throw refused(path, 'TOO_FAR_AHEAD');
  // The person named it, so it is not moved for them: they are told the next working day.
  if (!calendar.isWorkingDay(day)) throw refused(path, `DAY_OFF:${workingDayFrom(calendar, day)}`);
}

/** A date only moves later: the other side was told it has until the date in force. */
export function assertLater(path: string, given: string, current: string): void {
  if (given <= current) throw refused(path, `MUST_BE_LATER:${current}`);
}
