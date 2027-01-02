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

/** What the clock judges a permit by. */
export interface Timed {
  readonly status: PtwStatus;
  readonly validTo: Date;
  /** A stop of the client side or a consultant, which the end of the permit does not lift. */
  readonly stopStands: boolean;
}

export function effectiveStatus({ status, validTo, stopStands }: Timed, now: Date): PtwStatus {
  if (isOver(status) || stopStands) return status;
  if (now >= validTo) return 'expired';
  const renewable = now.getTime() >= validTo.getTime() - PTW_RENEWAL_WINDOW_HOURS * HOUR;
  return status === 'active' && renewable ? 'renewal_due' : status;
}

export function usableNow(permit: Timed & { readonly validFrom: Date }, now: Date): boolean {
  const effective = effectiveStatus(permit, now);
  return (effective === 'active' || effective === 'renewal_due') && now >= permit.validFrom;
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
