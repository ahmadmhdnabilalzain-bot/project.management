import { type WorkCalendar } from './calendar.js';
import { addDays, diffDays, type IsoDate, toEpochDay } from './dates.js';
import { inputInvalid } from './errors.js';

/** Working days from `from` to `to`, both inclusive. */
export type WorkingDayCount = (from: IsoDate, to: IsoDate) => number;

/** `[i]` is the number of working days among the first `i` days from `first` to `last`. */
export function workingDaysUpTo(
  calendar: WorkCalendar,
  first: IsoDate,
  last: IsoDate,
): readonly number[] {
  const upTo = [0];
  let count = 0;
  for (let offset = 0; offset <= diffDays(first, last); offset += 1) {
    if (calendar.isWorkingDay(addDays(first, offset))) count += 1;
    upTo.push(count);
  }
  return upTo;
}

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
  const upTo = workingDaysUpTo(calendar, first, last);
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

export interface WorkingDayIndex {
  readonly count: WorkingDayCount;
  /** `addWorkingDays` without the walk: the date `workingDays` further working days after `date`. */
  readonly after: (date: IsoDate, workingDays: number) => IsoDate;
}

/**
 * The same index for a caller that does not know its last day: it grows as far as it is asked and
 * asks the calendar about each day once. Dates before `first` are refused.
 */
export function growingWorkingDayIndex(calendar: WorkCalendar, first: IsoDate): WorkingDayIndex {
  const origin = toEpochDay(first);
  // `upTo[i]` is the number of working days among the first `i` days from `first`.
  const upTo = [0];
  const grow = (): void => {
    const day = addDays(first, upTo.length - 1);
    upTo.push((upTo.at(-1) ?? 0) + (calendar.isWorkingDay(day) ? 1 : 0));
  };
  const through = (position: number): number => {
    if (position < 0) throw inputInvalid('date', 'is outside the indexed range');
    while (upTo.length <= position) grow();
    return upTo[position] ?? 0;
  };
  return {
    count: (from, to) => {
      const start = toEpochDay(from) - origin;
      const end = toEpochDay(to) - origin + 1;
      return end <= start ? 0 : through(end) - through(start);
    },
    after: (date, workingDays) => {
      const start = toEpochDay(date) - origin + 1;
      if (workingDays === 0) return date;
      const target = through(start) + workingDays;
      while ((upTo.at(-1) ?? 0) < target) grow();
      // The first position that holds `target` working days: its last day is the answer.
      let low = start;
      let high = upTo.length - 1;
      while (low < high) {
        const middle = (low + high) >> 1;
        if ((upTo[middle] ?? 0) < target) low = middle + 1;
        else high = middle;
      }
      return addDays(first, low - 1);
    },
  };
}
