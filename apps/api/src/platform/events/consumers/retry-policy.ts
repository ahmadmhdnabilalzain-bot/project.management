import { EVENT_ERROR_CODES, EventError, isRetryableCode, type EventErrorCode } from '../errors.js';

/**
 * The most deliveries one event gets per consumer (ADR-0013 D5). The relay stamps it
 * on every job as BullMQ `attempts`, so it is the hard ceiling: a consumer may ask
 * for fewer attempts, never more.
 */
export const MAX_DELIVERY_ATTEMPTS = 8;

/** Base of the exponential wait: 5 s, 10 s, 20 s ... (ADR-0013 D5). */
export const RETRY_BASE_DELAY_MS = 5_000;

/** Fraction of the nominal wait that is random: the wait lies in [50 %, 100 %] of it. */
export const RETRY_JITTER = 0.5;

/** The value BullMQ reads as "do not retry, fail the job now". */
export const NO_RETRY = -1;

export interface RetryTiming {
  readonly baseDelayMs: number;
  readonly jitter: number;
}

export const DEFAULT_RETRY_TIMING: RetryTiming = {
  baseDelayMs: RETRY_BASE_DELAY_MS,
  jitter: RETRY_JITTER,
};

/**
 * The wait before the next attempt, after `attemptsMade` failed ones: nominally
 * `2 ^ (attemptsMade - 1) * base`, reduced by up to `jitter` of itself so a burst of
 * failures does not retry in lockstep. `random` returns a number in [0, 1).
 */
export function retryDelayMs(
  attemptsMade: number,
  random: () => number,
  timing: RetryTiming = DEFAULT_RETRY_TIMING,
): number {
  const nominal = timing.baseDelayMs * 2 ** Math.max(0, attemptsMade - 1);
  return Math.round(nominal * (1 - timing.jitter + random() * timing.jitter));
}

/** BullMQ's own failure text for a job whose worker stopped renewing its lock ("job stalled more than allowable limit"). */
const STALLED_MESSAGE = /\bstalled\b/i;

/**
 * The stable reason code a failed attempt carries. The wrapper rethrows an error
 * whose message is only the code (ADR-0013 D5), so the message is the code; any
 * other message is an error that bypassed the wrapper and counts as retryable, which
 * `attempts` keeps bounded. A job BullMQ itself failed for stalling is `JOB_STALLED`, so
 * a stall is never reported as a handler error.
 */
export function reasonCodeOf(error: unknown): EventErrorCode {
  if (error instanceof EventError) {
    return error.code;
  }
  const message = error instanceof Error ? error.message : undefined;
  if (message !== undefined && STALLED_MESSAGE.test(message)) {
    return EVENT_ERROR_CODES.jobStalled;
  }
  const known = Object.values(EVENT_ERROR_CODES).find((code) => code === message);
  return known ?? EVENT_ERROR_CODES.handlerRetryable;
}

/**
 * True when no further attempt will follow this failure: the reason is not
 * retryable, or `attempt` (1-based) was the consumer's last.
 */
export function isFinalFailure(
  code: EventErrorCode,
  attempt: number,
  maxAttempts: number,
): boolean {
  return !isRetryableCode(code) || attempt >= Math.min(maxAttempts, MAX_DELIVERY_ATTEMPTS);
}

/**
 * The BullMQ `settings.backoffStrategy` of one consumer's worker (ADR-0013 D5):
 * `-1` for a non-retryable reason or an exhausted consumer ceiling, which sends the
 * job straight to the failed set, otherwise the jittered exponential wait.
 */
export function createBackoffStrategy(
  maxAttempts: number,
  random: () => number = Math.random,
  timing: RetryTiming = DEFAULT_RETRY_TIMING,
): (attemptsMade: number, type?: string, error?: Error) => number {
  return (attemptsMade, _type, error) => {
    const code = reasonCodeOf(error);
    return isFinalFailure(code, attemptsMade, maxAttempts)
      ? NO_RETRY
      : retryDelayMs(attemptsMade, random, timing);
  };
}
