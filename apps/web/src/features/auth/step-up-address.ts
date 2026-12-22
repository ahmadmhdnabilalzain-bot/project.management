import type { StepUpLevel } from './step-up-requests';
import { sanitizeReturnTo } from './return-to';

/** What the server adds to the page a step-up goes back to when it did not happen. */
const MARK = 'step_up';
const RETRY_IN = 'retry_in';
const LEVEL_KEY = 'pm.stepUpLevel';
const WAIT_KEY = 'pm.stepUpWaitUntil';
/** The limits behind a wait are a minute long; anything far from that did not come from us. */
const LONGEST_WAIT_MINUTES = 60;

export type StepUpMark =
  { readonly kind: 'failed' } | { readonly kind: 'wait'; readonly minutes: number };

/** The minutes named by `retry_in`: a whole number within reason, otherwise one. */
export function minutesToWait(search: URLSearchParams): number {
  const minutes = Number(search.get(RETRY_IN));
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= LONGEST_WAIT_MINUTES ? minutes : 1;
}

export function markOf(location: string): StepUpMark | null {
  const search = new URL(location, 'http://x.invalid').searchParams;
  if (search.get(MARK) === 'failed') return { kind: 'failed' };
  return search.get(MARK) === 'wait' ? { kind: 'wait', minutes: minutesToWait(search) } : null;
}

/** The page itself, as a place to come back to: without what an earlier attempt left on it. */
export function withoutMark(location: string): string {
  const url = new URL(sanitizeReturnTo(location), 'http://x.invalid');
  if (url.searchParams.has(MARK)) {
    url.searchParams.delete(MARK);
    url.searchParams.delete(RETRY_IN);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Kept across the trip to the provider, so that "try again" asks for what was asked before. */
export function rememberLevel(storage: Storage, level: StepUpLevel): void {
  try {
    storage.setItem(LEVEL_KEY, level);
  } catch {
    // A blocked storage only means that trying again asks for the ordinary level.
  }
}

export function rememberedLevel(storage: Storage): StepUpLevel {
  try {
    return storage.getItem(LEVEL_KEY) === 'pm-mfa' ? 'pm-mfa' : 'pm-password';
  } catch {
    return 'pm-password';
  }
}

/** A wait the person closed the dialog of: it still holds until its end, and no longer after. */
const CLOSED = 'closed:';

export interface StepUpWait {
  readonly endsAt: number;
  /** What to tell the person the wait is. */
  readonly minutes: number;
}

function storedWait(storage: Storage): { until: number; isClosed: boolean } | null {
  try {
    const stored = storage.getItem(WAIT_KEY) ?? '';
    const isClosed = stored.startsWith(CLOSED);
    const until = Number(isClosed ? stored.slice(CLOSED.length) : stored);
    return until > 0 ? { until, isClosed } : null;
  } catch {
    return null;
  }
}

function storeWait(storage: Storage, value: string): void {
  try {
    storage.setItem(WAIT_KEY, value);
  } catch {
    // A blocked storage only means that a reload starts the wait again.
  }
}

/**
 * When a wait of this length ends, counted from the first time it was asked about, so that a reload
 * does not start it again. A stored time further off than the wait itself did not come from it, and
 * one that was closed and has passed belongs to an earlier wait.
 */
function waitEndsAt(storage: Storage, minutes: number, now: number): number {
  const latest = now + minutes * 60_000;
  const stored = storedWait(storage);
  const isCurrent =
    stored !== null && stored.until <= latest && !(stored.isClosed && stored.until <= now);
  const until = isCurrent ? stored.until : latest;
  storeWait(storage, String(until));
  return until;
}

/**
 * The wait in force now. The server asks for one with `minutes`; an action held back meanwhile
 * (`isRequired`) waits out whatever is still running.
 */
export function currentWait(
  storage: Storage,
  minutes: number | null,
  isRequired: boolean,
): StepUpWait | null {
  const now = Date.now();
  if (minutes !== null) return { endsAt: waitEndsAt(storage, minutes, now), minutes };
  if (!isRequired) return null;
  const until = storedWait(storage)?.until ?? 0;
  const left = Math.ceil((until - now) / 60_000);
  return left >= 1 && left <= LONGEST_WAIT_MINUTES ? { endsAt: until, minutes: left } : null;
}

/** The dialog was closed: a running wait still holds, a finished one is gone. */
export function closeWait(storage: Storage): void {
  const stored = storedWait(storage);
  if (stored !== null && stored.until > Date.now()) {
    storeWait(storage, `${CLOSED}${String(stored.until)}`);
  } else {
    forgetWait(storage);
  }
}

export function forgetWait(storage: Storage): void {
  try {
    storage.removeItem(WAIT_KEY);
  } catch {
    // Nothing was stored then either.
  }
}
