import { inputInvalid } from './errors.js';

/**
 * A calendar date as `YYYY-MM-DD`: an Asia/Dubai site date. Domain code never sees an instant,
 * so it never sees a time zone. Callers convert instants to the site date first (design §3.6).
 */
export type IsoDate = string;

const MS_PER_DAY = 86_400_000;

/** Whole days since 1970-01-01. Throws for anything that is not a real calendar date. */
export function toEpochDay(date: IsoDate): number {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
    throw inputInvalid('date', `must be YYYY-MM-DD, got "${date}"`);
  }
  const ms = Date.parse(`${date}T00:00:00.000Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== date) {
    throw inputInvalid('date', `is not a real calendar date: "${date}"`);
  }
  return ms / MS_PER_DAY;
}

export function fromEpochDay(epochDay: number): IsoDate {
  if (!Number.isSafeInteger(epochDay)) throw inputInvalid('epochDay', 'must be a safe integer');
  return new Date(epochDay * MS_PER_DAY).toISOString().slice(0, 10);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  if (!Number.isSafeInteger(days)) throw inputInvalid('days', 'must be a safe integer');
  return fromEpochDay(toEpochDay(date) + days);
}

/** `to - from` in calendar days. Negative when `to` is earlier. */
export function diffDays(from: IsoDate, to: IsoDate): number {
  return toEpochDay(to) - toEpochDay(from);
}

/** 0 = Sunday ... 6 = Saturday. */
export function dayOfWeek(date: IsoDate): number {
  return new Date(toEpochDay(date) * MS_PER_DAY).getUTCDay();
}
