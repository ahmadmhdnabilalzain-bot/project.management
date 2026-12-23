import { describe, expect, it } from 'vitest';
import { EVENT_ERROR_CODES, EventError } from '../errors.js';
import {
  createBackoffStrategy,
  isFinalFailure,
  MAX_DELIVERY_ATTEMPTS,
  NO_RETRY,
  reasonCodeOf,
  retryDelayMs,
} from './retry-policy.js';

const never = (): number => 0;
const always = (): number => 0.999999;

describe('retryDelayMs', () => {
  it('doubles from 5 s: the nominal waits of ADR-0013 D5', () => {
    const waits = [1, 2, 3, 4, 5, 6, 7].map((attempt) => retryDelayMs(attempt, always));
    expect(waits).toEqual([5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 320_000]);
  });

  it('is at least half of the nominal wait and never above it', () => {
    expect(retryDelayMs(3, never)).toBe(10_000);
    expect(retryDelayMs(3, () => 0.5)).toBe(15_000);
  });

  it('takes the timing from the caller, so tests can shrink it', () => {
    expect(retryDelayMs(2, always, { baseDelayMs: 10, jitter: 0 })).toBe(20);
  });
});

describe('reasonCodeOf', () => {
  it('reads the code of a typed error', () => {
    expect(reasonCodeOf(new EventError(EVENT_ERROR_CODES.envelopeTooOld))).toBe('ENVELOPE_TOO_OLD');
  });

  it.each(Object.values(EVENT_ERROR_CODES))(
    'reads a sanitised failure whose message is only %s',
    (code) => {
      expect(reasonCodeOf(new Error(code))).toBe(code);
    },
  );

  it("reads BullMQ's own stall failure as JOB_STALLED, not as a handler error", () => {
    expect(reasonCodeOf(new Error('job stalled more than allowable limit'))).toBe('JOB_STALLED');
  });

  it('treats an unknown message, a missing error and a non-error as retryable', () => {
    expect(reasonCodeOf(new Error('boom'))).toBe('HANDLER_RETRYABLE');
    expect(reasonCodeOf(undefined)).toBe('HANDLER_RETRYABLE');
    expect(reasonCodeOf('HANDLER_NON_RETRYABLE')).toBe('HANDLER_RETRYABLE');
  });
});

describe('isFinalFailure', () => {
  it('is final at once for a non-retryable reason', () => {
    expect(isFinalFailure('HANDLER_NON_RETRYABLE', 1, 8)).toBe(true);
    expect(isFinalFailure('EVENT_CONTRACT_INVALID', 1, 8)).toBe(true);
  });

  it('retries an unknown event version: a newer worker may know it (rolling upgrade)', () => {
    expect(isFinalFailure('UNKNOWN_EVENT_VERSION', 1, 8)).toBe(false);
    expect(isFinalFailure('UNKNOWN_EVENT_VERSION', 8, 8)).toBe(true);
  });

  it('is final on the last attempt of the consumer, never later than the ceiling', () => {
    expect(isFinalFailure('HANDLER_RETRYABLE', 2, 3)).toBe(false);
    expect(isFinalFailure('HANDLER_RETRYABLE', 3, 3)).toBe(true);
    expect(isFinalFailure('DB_UNAVAILABLE', MAX_DELIVERY_ATTEMPTS, 99)).toBe(true);
  });
});

describe('createBackoffStrategy', () => {
  const strategy = createBackoffStrategy(3, always, { baseDelayMs: 100, jitter: 0 });

  it('waits and retries a retryable failure', () => {
    expect(strategy(1, 'custom', new Error('HANDLER_RETRYABLE'))).toBe(100);
    expect(strategy(2, 'custom', new Error('DB_UNAVAILABLE'))).toBe(200);
  });

  it('returns -1, the BullMQ "fail now" value, for a non-retryable reason', () => {
    expect(strategy(1, 'custom', new Error('HANDLER_NON_RETRYABLE'))).toBe(NO_RETRY);
    expect(strategy(1, 'custom', new Error('INVALID_ENVELOPE_SIGNATURE'))).toBe(NO_RETRY);
  });

  it('returns -1 once the consumer has used its attempts', () => {
    expect(strategy(3, 'custom', new Error('HANDLER_RETRYABLE'))).toBe(NO_RETRY);
  });
});
