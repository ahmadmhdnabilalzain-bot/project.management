import { metrics, type Meter } from '@opentelemetry/api';
import { PROBLEM_CODES, type LoginFailedCode } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';
import { createCounter } from '../../platform/telemetry/metrics/instruments.js';
import {
  loginRefusedLocation,
  safeReturnTo,
  stepUpFailedLocation,
  stepUpWaitLocation,
} from './domain/return-to.js';
import { LoginBusyError } from './services/auth-flow.service.js';
import { RateLimitedError } from './services/rate-limiter.js';

/** Minutes a person is asked to wait, when the refusal is one that passes by itself. */
function minutesToWait(error: unknown): number | null {
  if (error instanceof RateLimitedError || error instanceof LoginBusyError) {
    return Math.max(1, Math.ceil(error.retryAfterSeconds / 60));
  }
  return null;
}

function failedCodeOf(error: unknown): LoginFailedCode {
  if (error instanceof RateLimitedError) return 'RATE_LIMITED';
  if (error instanceof LoginBusyError) return 'LOGIN_BUSY';
  const code = error instanceof DomainError ? error.code : null;
  // Both mean that no session can be kept: the store, or the key that seals what is in it.
  const isStoreOutage =
    code === PROBLEM_CODES.sessionStoreUnavailable || code === PROBLEM_CODES.sessionKeyUnavailable;
  return isStoreOutage ? 'SESSION_STORE_UNAVAILABLE' : 'LOGIN_FAILED';
}

/** Where a refused sign-in navigation lands: the sign-in failure page. */
export function refusedSignInLocation(error: unknown): string {
  return loginRefusedLocation(failedCodeOf(error), minutesToWait(error));
}

/** Where a refused step-up navigation lands: the page it was asked from, marked. */
export function refusedStepUpLocation(error: unknown, returnTo: string | undefined): string {
  const minutes = minutesToWait(error);
  return minutes === null
    ? stepUpFailedLocation(safeReturnTo(returnTo))
    : stepUpWaitLocation(safeReturnTo(returnTo), minutes);
}

/**
 * Whether a person is looking at what comes back: a browser says so with `Sec-Fetch-Mode`, and one
 * that does not send it asks for HTML.
 */
export function isPageNavigation(headers: {
  readonly 'sec-fetch-mode'?: string | string[] | undefined;
  readonly accept?: string | undefined;
}): boolean {
  const mode = headers['sec-fetch-mode'];
  if (mode !== undefined) return mode === 'navigate';
  return headers.accept?.includes('text/html') ?? false;
}

/** A refusal the service chose: a limit, a busy queue, or anything else the caller can put right. */
function isExpected(error: unknown): boolean {
  if (error instanceof LoginBusyError) return true;
  return error instanceof DomainError && error.status < 500;
}

export function createFailureCounter(meter: Meter = metrics.getMeter('pm.auth')): () => void {
  const counter = createCounter(meter, 'pm.auth.failures');
  return () => {
    counter.add(1, {});
  };
}

interface RefusalLog {
  warn(context: object, message: string): void;
  error(context: object, message: string): void;
}

/**
 * Records a navigation that was redirected. The response is a 302, so nothing else would count a
 * failure of ours: it is logged as an error and counted in `pm.auth.failures`.
 */
export function createRefusalRecorder(
  log: RefusalLog,
  countFailure: () => void,
): (error: unknown, requestId: string) => void {
  return (error, requestId) => {
    if (isExpected(error)) {
      log.warn({ err: error, requestId }, 'Sign-in navigation refused');
      return;
    }
    log.error({ err: error, requestId }, 'Sign-in navigation failed');
    countFailure();
  };
}
