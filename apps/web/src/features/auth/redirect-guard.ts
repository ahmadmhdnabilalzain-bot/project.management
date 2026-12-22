/**
 * Stops an endless sign-in loop. If the server finishes sign-in but the browser does not keep or
 * send the session cookie (a wrong origin, plain HTTP, blocked cookies), the app would otherwise
 * send the person to sign in again and again. A second automatic redirect this soon after the
 * first is refused, and the person sees an error with a button instead.
 */
import { describeError, logger } from '../../observability/logger';

const KEY = 'pm.signin.started';
const LOOP_WINDOW_MS = 10_000;

/** Storage may be blocked by the browser; the guard is a safety net and must never break sign-in. */
function attempt<T>(action: () => T, fallback: T): T {
  try {
    return action();
  } catch (error) {
    logger.warn('Session storage is not available.', describeError(error));
    return fallback;
  }
}

export function wasJustSentToSignIn(storage: Storage, now: number): boolean {
  const started = Number(attempt(() => storage.getItem(KEY), null));
  return Number.isFinite(started) && started > 0 && now - started < LOOP_WINDOW_MS;
}

export function markSentToSignIn(storage: Storage, now: number): void {
  attempt(() => {
    storage.setItem(KEY, String(now));
  }, undefined);
}

export function clearSignInMark(storage: Storage): void {
  attempt(() => {
    storage.removeItem(KEY);
  }, undefined);
}
