/**
 * Civil dates and the Asia/Dubai clock.
 *
 * A civil date is a calendar day with no time and no zone, written `YYYY-MM-DD` (conventions
 * section 8, forms design FD-8). Working-day arithmetic runs on civil dates only, so it never
 * shifts by a time zone. An instant (a `Date`) becomes a civil date through `dubaiDateOf`, the
 * one place a zone is applied.
 *
 * UAE time is UTC+4 with no daylight saving. The zone is still named (`Asia/Dubai`) and read
 * through `Intl`, not hard-coded as an offset, so the rule is visible and a change in the tz
 * database reaches this code.
 */

/** `YYYY-MM-DD` of a real calendar day. The brand stops an arbitrary string being passed as a date. */
export type CivilDate = string & { readonly __brand: 'CivilDate' };

/** ISO weekday: Monday is 1, Sunday is 7. */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export const CALENDAR_TIME_ZONE = 'Asia/Dubai';

const MS_PER_DAY = 86_400_000;
const CIVIL_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export class InvalidCivilDateError extends Error {
  constructor(input: string) {
    super(`Not a calendar date (expected YYYY-MM-DD): ${JSON.stringify(input)}`);
    this.name = 'InvalidCivilDateError';
  }
}

/** Days since 1970-01-01 for a civil date. Throws `InvalidCivilDateError` for a non-date such as 2026-02-30. */
function toEpochDay(input: string): number {
  const parts = CIVIL_DATE_PATTERN.exec(input);
  if (parts === null) {
    throw new InvalidCivilDateError(input);
  }
  const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  const milliseconds = Date.UTC(year, month - 1, day);
  const roundTrip = new Date(milliseconds);
  if (
    roundTrip.getUTCFullYear() !== year ||
    roundTrip.getUTCMonth() !== month - 1 ||
    roundTrip.getUTCDate() !== day
  ) {
    throw new InvalidCivilDateError(input);
  }
  return milliseconds / MS_PER_DAY;
}

function fromEpochDay(epochDay: number): CivilDate {
  return new Date(epochDay * MS_PER_DAY).toISOString().slice(0, 10) as CivilDate;
}

/** Validates a string as a civil date. Throws `InvalidCivilDateError`, so bad data never reaches arithmetic. */
export function civilDate(input: string): CivilDate {
  toEpochDay(input);
  return input as CivilDate;
}

/** The civil date `days` after `date` (negative for before). Calendar days, no weekend logic. */
export function addDays(date: CivilDate, days: number): CivilDate {
  return fromEpochDay(toEpochDay(date) + days);
}

/** Calendar days from `from` to `to`: positive when `to` is later. */
export function daysBetween(from: CivilDate, to: CivilDate): number {
  return toEpochDay(to) - toEpochDay(from);
}

export function isoWeekday(date: CivilDate): IsoWeekday {
  // 1970-01-01 was a Thursday (ISO 4).
  const weekday = ((((toEpochDay(date) + 3) % 7) + 7) % 7) + 1;
  return weekday as IsoWeekday;
}

const dubaiDateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: CALENDAR_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The civil date in Asia/Dubai of an instant: 20:00Z on the 6th is already the 7th in Dubai. */
export function dubaiDateOf(instant: Date): CivilDate {
  if (Number.isNaN(instant.getTime())) {
    throw new RangeError('Cannot read a calendar date from an invalid instant.');
  }
  const parts = dubaiDateFormat.formatToParts(instant);
  const part = (type: string): string => parts.find((entry) => entry.type === type)?.value ?? '';
  return civilDate(`${part('year')}-${part('month')}-${part('day')}`);
}

/**
 * Moves an instant by whole Dubai calendar days, keeping the Dubai time of day. UAE has no daylight
 * saving, so a calendar day is exactly 24 hours here.
 */
export function addDubaiDays(instant: Date, days: number): Date {
  if (Number.isNaN(instant.getTime())) {
    throw new RangeError('Cannot move an invalid instant.');
  }
  return new Date(instant.getTime() + days * MS_PER_DAY);
}
