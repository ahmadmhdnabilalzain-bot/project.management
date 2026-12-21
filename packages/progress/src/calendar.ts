import { addDays, dayOfWeek, diffDays, type IsoDate, toEpochDay } from './dates.js';
import { assertInt, assertIntInRange } from './int.js';
import { inputInvalid } from './errors.js';

/**
 * The project calendar. The UAE working week and the holidays are data (spec 01 `calendar`), so
 * this package hard-codes neither: the caller supplies the days off.
 */
export interface WorkCalendar {
  isWorkingDay(date: IsoDate): boolean;
}

export interface CalendarDefinition {
  /** Weekdays that are never working days, 0 = Sunday ... 6 = Saturday. */
  readonly nonWorkingWeekdays: readonly number[];
  /** Extra non-working dates (public holidays, site closures). */
  readonly holidays: readonly IsoDate[];
}

export function createCalendar(definition: CalendarDefinition): WorkCalendar {
  const weekdays = new Set<number>();
  for (const weekday of definition.nonWorkingWeekdays) {
    assertIntInRange(weekday, 'nonWorkingWeekdays[]', 0, 6);
    weekdays.add(weekday);
  }
  if (weekdays.size === 7) {
    throw inputInvalid('nonWorkingWeekdays', 'must leave at least one working weekday');
  }
  const holidays = new Set<IsoDate>(definition.holidays);
  for (const holiday of holidays) toEpochDay(holiday);
  return {
    isWorkingDay: (date) => !weekdays.has(dayOfWeek(date)) && !holidays.has(date),
  };
}

/** Working days from `from` to `to`, both inclusive. 0 when `to` is before `from`. */
export function countWorkingDays(calendar: WorkCalendar, from: IsoDate, to: IsoDate): number {
  const span = diffDays(from, to);
  let count = 0;
  for (let offset = 0; offset <= span; offset += 1) {
    if (calendar.isWorkingDay(addDays(from, offset))) count += 1;
  }
  return count;
}

/**
 * The date reached after `workingDays` further working days. `date` itself is not counted, so
 * `addWorkingDays(c, d, 0)` is `d`, even when `d` is a day off.
 */
export function addWorkingDays(
  calendar: WorkCalendar,
  date: IsoDate,
  workingDays: number,
): IsoDate {
  toEpochDay(date);
  assertInt(workingDays, 'workingDays');
  if (workingDays < 0) throw inputInvalid('workingDays', 'must not be negative');
  let current = date;
  let remaining = workingDays;
  while (remaining > 0) {
    current = addDays(current, 1);
    if (calendar.isWorkingDay(current)) remaining -= 1;
  }
  return current;
}
