/** Reading one field. Each returns undefined for a value it cannot take; the caller records it. */
import { fromEpochDay, toEpochDay, type IsoDate } from '@pm/progress';
import { FILE_LIMITS } from './limits.js';

const DATE = /^(\d{4}-\d{2}-\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/;

/** The day of `2027-01-04`, with or without a time; only a real date between 1900 and 2199. */
export function dayOf(value: string): IsoDate | undefined {
  const day = DATE.exec(value)?.[1];
  if (day === undefined || day < '1900-01-01' || day > '2199-12-31') return undefined;
  // `Date` rolls 30 February over into March; a real date survives the round trip.
  const time = Date.parse(`${day}T00:00:00Z`);
  const real = !Number.isNaN(time) && new Date(time).toISOString().startsWith(day);
  return real ? day : undefined;
}

/** The day a spreadsheet numbers so: 1 is 1899-12-31. */
export function dayOfSerial(serial: string): IsoDate | undefined {
  const days = Number(serial);
  if (!/^\d{1,6}$/.test(serial) || days < 1 || days > 109_573) return undefined;
  return fromEpochDay(toEpochDay('1899-12-30') + days);
}

export function numberOf(value: string): number | undefined {
  if (!/^-?\d{1,12}(\.\d{1,8})?$/.test(value)) return undefined;
  return Number(value);
}

export const textOf = (value: string): string =>
  value.replace(/\s+/g, ' ').trim().slice(0, FILE_LIMITS.text);

/**
 * Hours as whole days of a calendar, to the nearest day and half away from zero (design
 * programme.md §7.1); says whether that changed anything.
 */
export function daysOfHours(
  hours: number,
  hoursPerDay: number,
): { readonly days: number; readonly rounded: boolean } {
  const exact = hours / hoursPerDay;
  const days = Math.sign(exact) * Math.round(Math.abs(exact));
  return { days: days === 0 ? 0 : days, rounded: Math.abs(exact - days) > 1e-6 };
}

/** A duration as whole days: work under one day stays one day, not a milestone. */
export function durationDays(
  hours: number,
  hoursPerDay: number,
): { readonly days: number; readonly rounded: boolean } {
  const result = daysOfHours(hours, hoursPerDay);
  return hours > 0 && result.days === 0 ? { days: 1, rounded: true } : result;
}

/** An empty field states nothing. */
export const orNull = (value: string | undefined): string | null =>
  value === undefined || value === '' ? null : value;

/** The highest whole-number id of a file; a loop, as a spread has a limit on its length. */
export function highestId(ids: Iterable<string>): number {
  let highest = 0;
  for (const id of ids) {
    const number = Number(id);
    if (Number.isSafeInteger(number) && number > highest) highest = number;
  }
  return highest;
}
