import { PROBLEM_CODES, type LoginFailedCode } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';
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
  return code === PROBLEM_CODES.sessionStoreUnavailable
    ? 'SESSION_STORE_UNAVAILABLE'
    : 'LOGIN_FAILED';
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
