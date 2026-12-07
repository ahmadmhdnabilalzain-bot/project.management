import { z } from 'zod';

/**
 * Calendar date as `YYYY-MM-DD`. Rules apply to whole UAE calendar days, so dates
 * carry no time zone; callers convert instants to the site's (Asia/Dubai) date first.
 * ISO dates sort correctly as strings, which keeps comparisons trivial and exact.
 */
export type IsoDate = string;

function isRealCalendarDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u, { error: 'must be a date as YYYY-MM-DD' })
  .refine(isRealCalendarDate, { error: 'must be a real calendar date' });

/**
 * Half-open interval `[from, to)`: `from` is the first effective day, `to` is the first
 * day it is no longer effective. `to` omitted means open-ended. Adjacent intervals
 * (`to` of one equals `from` of the next) therefore never overlap and never leave a gap.
 */
export interface DateInterval {
  readonly from: IsoDate;
  readonly to?: IsoDate | undefined;
}

export function intervalContains(interval: DateInterval, date: IsoDate): boolean {
  return date >= interval.from && (interval.to === undefined || date < interval.to);
}

export function intervalsOverlap(a: DateInterval, b: DateInterval): boolean {
  const aStartsBeforeBEnds = b.to === undefined || a.from < b.to;
  const bStartsBeforeAEnds = a.to === undefined || b.from < a.to;
  return aStartsBeforeBEnds && bStartsBeforeAEnds;
}

/** True when `inner` lies entirely inside `outer`. */
export function intervalWithin(inner: DateInterval, outer: DateInterval): boolean {
  if (inner.from < outer.from) return false;
  if (outer.to === undefined) return true;
  return inner.to !== undefined && inner.to <= outer.to;
}

export function describeInterval(interval: DateInterval): string {
  return `[${interval.from}, ${interval.to ?? 'open'})`;
}
