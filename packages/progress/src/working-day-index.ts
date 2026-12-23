import { type WorkCalendar } from './calendar.js';
import { addDays, diffDays, type IsoDate, toEpochDay } from './dates.js';
import { inputInvalid } from './errors.js';

/** Working days from `from` to `to`, both inclusive. */
export type WorkingDayCount = (from: IsoDate, to: IsoDate) => number;

/**
 * Counts every working day from `first` to `last` once, so that each later count is one
 * subtraction, however long the range. For many counts over one calendar. A count that leaves
 * the indexed range is refused rather than cut short.
 */
export function indexWorkingDays(
  calendar: WorkCalendar,
  first: IsoDate,
  last: IsoDate,
): WorkingDayCount {
  const origin = toEpochDay(first);
  // `upTo[i]` is the number of working days among the first `i` days of the range.
  const upTo = [0];
  let count = 0;
  for (let offset = 0; offset <= diffDays(first, last); offset += 1) {
    if (calendar.isWorkingDay(addDays(first, offset))) count += 1;
    upTo.push(count);
  }
  const at = (position: number): number => {
    const value = upTo[position];
    if (value === undefined) throw inputInvalid('date', 'is outside the indexed range');
    return value;
  };
  return (from, to) => {
    const start = toEpochDay(from) - origin;
    const end = toEpochDay(to) - origin + 1;
    return end <= start ? 0 : at(end) - at(start);
  };
}
