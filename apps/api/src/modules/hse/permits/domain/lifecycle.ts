/**
 * What the clock says about a permit (design 04-hse-core §3.1). Instants are compared as
 * instants; calendar days are Dubai's. A permit that ended is `expired` whether or not the sweep
 * has run.
 */
import {
  PTW_INCOMPATIBLE,
  PTW_MAX_VALID_HOURS,
  PTW_RENEWAL_WINDOW_HOURS,
  type PtwStatus,
  type PtwTypeKey,
} from '@pm/contracts';
import { addDays, dubaiDateOf } from '../../../../platform/calendar/civil-date.js';

const HOUR = 3_600_000;

export const isOver = (status: PtwStatus): boolean => status === 'expired' || status === 'closed';

export function effectiveStatus(status: PtwStatus, validTo: Date, now: Date): PtwStatus {
  if (isOver(status)) return status;
  if (now >= validTo) return 'expired';
  const renewable = now.getTime() >= validTo.getTime() - PTW_RENEWAL_WINDOW_HOURS * HOUR;
  return status === 'active' && renewable ? 'renewal_due' : status;
}

export function usableNow(
  status: PtwStatus,
  window: { readonly validFrom: Date; readonly validTo: Date },
  now: Date,
): boolean {
  const effective = effectiveStatus(status, window.validTo, now);
  return (effective === 'active' || effective === 'renewal_due') && now >= window.validFrom;
}

export const validityAllowed = (from: Date, to: Date): boolean =>
  to > from && to.getTime() - from.getTime() <= PTW_MAX_VALID_HOURS * HOUR;

/** Renewals do not stretch a permit past the longest time of its kind. */
export const withinTotal = (validFrom: Date, validTo: Date, maxTotalDays: number): boolean =>
  validTo.getTime() - validFrom.getTime() <= maxTotalDays * 24 * HOUR;

export const leadTimeMet = (leadDays: number, validFrom: Date, now: Date): boolean =>
  dubaiDateOf(validFrom) >= addDays(dubaiDateOf(now), leadDays);

export const isIncompatible = (one: PtwTypeKey, other: PtwTypeKey): boolean =>
  PTW_INCOMPATIBLE.some(([a, b]) => (a === one && b === other) || (a === other && b === one));

/** One location holds the other, or they are the same. */
export function sharesPlace(one: string, other: string): boolean {
  const slashed = (path: string) => (path.endsWith('/') ? path : `${path}/`);
  return slashed(one).startsWith(slashed(other)) || slashed(other).startsWith(slashed(one));
}
