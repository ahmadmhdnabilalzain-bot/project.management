import { fromEpochDay, type IsoDate, toEpochDay } from '@pm/progress';
import { ScheduleError } from './errors.js';
import type { CalendarInput } from './types.js';

const FIRST_DAY = toEpochDay('2000-01-01');
const LAST_DAY = toEpochDay('2099-12-31');

/**
 * A date outside the calendar. It says on which side, because a search over days has to tell a
 * day that is too early to count from apart from one that is too late.
 */
export class OutOfRange extends ScheduleError {
  constructor(readonly before: boolean) {
    super('SCHEDULE_OUT_OF_RANGE', 'A date falls outside 2000 to 2099.');
  }
}

/** A date as a day number since 1970, refused when it is not a real date of the range. */
export function dayOf(date: IsoDate): number {
  let day: number;
  try {
    day = toEpochDay(date);
  } catch (error) {
    throw new ScheduleError('SCHEDULE_INPUT_INVALID', (error as Error).message);
  }
  if (day < FIRST_DAY || day > LAST_DAY) throw new OutOfRange(day < FIRST_DAY);
  return day;
}

export const dateOf = fromEpochDay;

/**
 * The working days of one calendar as a sorted list, so that every step is a binary search or
 * an index, however far it goes. Days are numbers since 1970.
 */
export class WorkDays {
  private readonly days: readonly number[];

  constructor(calendar: CalendarInput) {
    const off = new Set(calendar.weekdaysOff);
    if ([...off].some((d) => !Number.isInteger(d) || d < 1 || d > 7) || off.size >= 7) {
      throw new ScheduleError(
        'SCHEDULE_CALENDAR_INVALID',
        `Calendar ${calendar.id} needs weekdays from 1 to 7 and one working weekday.`,
      );
    }
    const holidays = new Set(calendar.holidays.map(dayOf));
    const extra = new Set((calendar.extraWorkingDays ?? []).map(dayOf));
    const days: number[] = [];
    for (let day = FIRST_DAY; day <= LAST_DAY; day += 1) {
      // Day 0, 1 January 1970, was a Thursday: ISO weekday 4.
      const weekday = ((day + 3) % 7) + 1;
      if (extra.has(day) || (!off.has(weekday) && !holidays.has(day))) days.push(day);
    }
    this.days = days;
  }

  /** How many working days come before `day`. */
  position(day: number): number {
    let low = 0;
    let high = this.days.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((this.days[middle] ?? 0) < day) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  /** The working day at a position, refused outside the calendar's range. */
  at(position: number): number {
    const day = this.days[position];
    if (day === undefined) throw new OutOfRange(position < 0);
    return day;
  }

  onOrAfter = (day: number): number => this.at(this.position(day));

  after = (day: number): number => this.at(this.position(day + 1));

  onOrBefore = (day: number): number => this.at(this.position(day + 1) - 1);

  before = (day: number): number => this.at(this.position(day) - 1);

  /** The n-th working day after `day`, or before it when n is negative; `day` itself for 0. */
  shift(day: number, n: number): number {
    if (n === 0) return day;
    return this.at(n > 0 ? this.position(day + 1) + n - 1 : this.position(day) + n);
  }

  /** The last working day for which `holds` is true; `holds` must be true, then false. */
  lastWhere(holds: (day: number) => boolean): number {
    let low = 0;
    let high = this.days.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (holds(this.days[middle] ?? 0)) low = middle + 1;
      else high = middle;
    }
    return this.at(low - 1);
  }
}
