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

/**
 * When a wait of this length ends, counted from the first time it was asked about, so that a reload
 * does not start it again. A stored time further off than the wait itself did not come from it.
 */
export function waitEndsAt(storage: Storage, minutes: number, now: number): number {
  const latest = now + minutes * 60_000;
  try {
    const stored = Number(storage.getItem(WAIT_KEY));
    if (stored > 0 && stored <= latest) return stored;
    storage.setItem(WAIT_KEY, String(latest));
  } catch {
    // A blocked storage only means that a reload starts the wait again.
  }
  return latest;
}

export function forgetWait(storage: Storage): void {
  try {
    storage.removeItem(WAIT_KEY);
  } catch {
    // Nothing was stored then either.
  }
}
