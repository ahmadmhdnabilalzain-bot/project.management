import {
  addDays,
  addDubaiDays,
  type CivilDate,
  civilDate,
  daysBetween,
  dubaiDateOf,
  type IsoWeekday,
  isoWeekday,
} from './civil-date.js';

/** The default weekend: Saturday and Sunday (spec 01 section 6.6, the UAE week since 2022). */
export const DEFAULT_WEEKEND: readonly IsoWeekday[] = [6, 7];

/**
 * The data a calendar is built from. Weekend days and holidays are tenant settings, never
 * computed: UAE holidays follow the lunar calendar and are announced late.
 */
export interface CalendarRules {
  /** ISO weekdays that are not working days. At most six, so a working day always exists. */
  readonly weekendDays: readonly IsoWeekday[];
  /** Public holidays as civil dates in Asia/Dubai. A holiday on a weekend changes nothing. */
  readonly holidays: readonly string[];
  /**
   * The holidays no authority announcement has been recorded for (expected from the statutory
   * rule, or moon-sighting estimates). They count as holidays like any other; a screen that shows
   * a due date across one says the date is unconfirmed.
   */
  readonly unconfirmedHolidays?: readonly string[];
}

export class InvalidCalendarRulesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidCalendarRulesError';
  }
}

/**
 * The largest step `addWorkingDays` accepts. About 150 working years: far past any SLA or notice,
 * and it bounds the walk. The walk always ends: the constructor guarantees one working weekday,
 * and the holidays are a finite list.
 */
export const MAX_WORKING_DAY_OFFSET = 40_000;

const ALL_WEEKDAYS: readonly IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7];

// The UAE keeps no daylight saving, so a Dubai day starts at a fixed offset.
const dubaiStartOf = (date: CivilDate): number => Date.parse(`${date}T00:00:00+04:00`);

/**
 * A working-day calendar: pure, immutable, with no clock and no database. Dates in and out are
 * civil dates (`YYYY-MM-DD`); instants meet it only through the `...Instant` helpers, which read
 * the Asia/Dubai date first.
 *
 * Counting convention, so every module agrees (and the round trip below holds):
 * - `addWorkingDays(date, n)` for n > 0 is the n-th working day AFTER `date`. For n < 0 it is the
 *   n-th working day BEFORE `date`. For n = 0 it is `date` itself, working or not.
 * - `workingDaysBetween(from, to)` counts the working days in the half-open range (from, to] when
 *   `to` is after `from`, and the negative of the working days in [to, from) when `to` is before.
 * - So `workingDaysBetween(d, addWorkingDays(d, n)) === n` for every date and every n.
 */
export class WorkingCalendar {
  private readonly weekend: ReadonlySet<IsoWeekday>;
  private readonly holidaySet: ReadonlySet<string>;
  private readonly unconfirmedSet: ReadonlySet<string>;

  constructor(rules: CalendarRules) {
    const weekend = new Set<IsoWeekday>();
    for (const day of rules.weekendDays) {
      if (!ALL_WEEKDAYS.includes(day)) {
        throw new InvalidCalendarRulesError(
          `Weekend day ${String(day)} is not an ISO weekday (1 to 7).`,
        );
      }
      weekend.add(day);
    }
    if (weekend.size >= ALL_WEEKDAYS.length) {
      throw new InvalidCalendarRulesError('A week with no working day cannot be a calendar.');
    }
    this.weekend = weekend;
    this.holidaySet = new Set(rules.holidays.map((holiday) => civilDate(holiday)));
    this.unconfirmedSet = new Set(
      (rules.unconfirmedHolidays ?? []).map((holiday) => civilDate(holiday)),
    );
  }

  /** True when `date` is neither a weekend day nor a holiday. */
  isWorkingDay(date: CivilDate): boolean {
    return !this.weekend.has(isoWeekday(date)) && !this.holidaySet.has(date);
  }

  /** True when `date` is a holiday that no announcement has confirmed yet. */
  isUnconfirmedHoliday(date: CivilDate): boolean {
    return this.holidaySet.has(date) && this.unconfirmedSet.has(date);
  }

  /** `date` shifted by `offset` working days; see the counting convention on the class. */
  addWorkingDays(date: CivilDate, offset: number): CivilDate {
    if (!Number.isInteger(offset) || Math.abs(offset) > MAX_WORKING_DAY_OFFSET) {
      throw new RangeError(
        `Working-day offset must be a whole number within ${String(MAX_WORKING_DAY_OFFSET)}.`,
      );
    }
    const step = offset < 0 ? -1 : 1;
    let remaining = Math.abs(offset);
    let current = date;
    while (remaining > 0) {
      current = addDays(current, step);
      if (this.isWorkingDay(current)) {
        remaining -= 1;
      }
    }
    return current;
  }

  /** Working days from `from` to `to`; see the counting convention on the class. */
  workingDaysBetween(from: CivilDate, to: CivilDate): number {
    const span = daysBetween(from, to);
    if (span === 0) {
      return 0;
    }
    const forward = span > 0;
    let count = 0;
    for (let offset = 0; offset < Math.abs(span); offset += 1) {
      // Forward counts (from, to]: from + 1 .. to. Backward counts [to, from): to .. from - 1.
      const day = forward ? addDays(from, offset + 1) : addDays(to, offset);
      if (this.isWorkingDay(day)) {
        count += 1;
      }
    }
    return forward ? count : -count;
  }

  /** True when the Dubai calendar day of `instant` is a working day. */
  isWorkingInstant(instant: Date): boolean {
    return this.isWorkingDay(dubaiDateOf(instant));
  }

  /**
   * `instant` moved by working days, keeping its Dubai time of day (spec 01 section 6.6 step 2).
   * It counts from the Dubai DATE of the instant, so 21:00Z on the 6th (01:00 on the 7th in
   * Dubai) counts from the 7th. Working hours and closing times are not applied here.
   *
   * A clock (`offset` above 0) that starts on a non-working day starts on the next working day
   * (step 1), so one working day from a Saturday is Tuesday, not Monday.
   */
  addWorkingDaysToInstant(instant: Date, offset: number): Date {
    const start = dubaiDateOf(instant);
    const target = this.addWorkingDays(offset > 0 ? this.clockStartDate(start) : start, offset);
    return addDubaiDays(instant, daysBetween(start, target));
  }

  /**
   * Working days between the Dubai dates of two instants. Going forward, a `from` on a non-working
   * day counts from the next working day, so elapsed time agrees with `addWorkingDaysToInstant`.
   */
  workingDaysBetweenInstants(from: Date, to: Date): number {
    const start = dubaiDateOf(from);
    const end = dubaiDateOf(to);
    if (daysBetween(start, end) <= 0) {
      return this.workingDaysBetween(start, end);
    }
    const clockStart = this.clockStartDate(start);
    return daysBetween(clockStart, end) <= 0 ? 0 : this.workingDaysBetween(clockStart, end);
  }

  /**
   * The working time from `from` to `to`, in milliseconds: every instant whose Dubai date is a
   * working day. 0 when `to` is not after `from`.
   */
  workingMsBetween(from: Date, to: Date): number {
    let total = 0;
    let cursor = from.getTime();
    while (cursor < to.getTime()) {
      const day = dubaiDateOf(new Date(cursor));
      const end = Math.min(dubaiStartOf(addDays(day, 1)), to.getTime());
      if (this.isWorkingDay(day)) {
        total += end - cursor;
      }
      cursor = end;
    }
    return total;
  }

  /** The inverse of `workingMsBetween`: the moment `ms` of working time after `from`. */
  addWorkingMs(from: Date, ms: number): Date {
    let remaining = Math.max(0, ms);
    let cursor = from.getTime();
    while (remaining > 0) {
      const day = dubaiDateOf(new Date(cursor));
      const end = dubaiStartOf(addDays(day, 1));
      if (this.isWorkingDay(day)) {
        const used = Math.min(end - cursor, remaining);
        remaining -= used;
        cursor += used;
      } else {
        cursor = end;
      }
    }
    return new Date(cursor);
  }

  /**
   * `addWorkingMs` for a deadline: time that runs out at midnight before days off is due when work
   * starts again, as a deadline is set. Otherwise a question asked and answered at once would bring
   * the deadline forward. A reminder keeps the moment the plain sum gives it.
   */
  addWorkingMsToDeadline(from: Date, ms: number): Date {
    let due = this.addWorkingMs(from, ms);
    while (ms > 0 && !this.isWorkingDay(dubaiDateOf(due))) {
      due = new Date(dubaiStartOf(addDays(dubaiDateOf(due), 1)));
    }
    return due;
  }

  /** The day a clock that starts on `date` runs from: `date`, or the next working day. */
  private clockStartDate(date: CivilDate): CivilDate {
    return this.isWorkingDay(date) ? date : this.addWorkingDays(date, 1);
  }
}

/** The calendar a tenant with no settings gets: Saturday and Sunday off, no holidays. */
export const defaultWorkingCalendar = (): WorkingCalendar =>
  new WorkingCalendar({ weekendDays: DEFAULT_WEEKEND, holidays: [] });

/** `date` itself when it is a working day, else the next one. */
export function workingDayFrom(calendar: WorkingCalendar, date: CivilDate): CivilDate {
  let day = date;
  // A calendar always has a working weekday, so this ends; the bound guards a broken holiday list.
  for (let step = 0; step < 366; step += 1) {
    if (calendar.isWorkingDay(day)) return day;
    day = addDays(day, 1);
  }
  throw new InvalidCalendarRulesError(`No working day in the year after ${date}.`);
}
