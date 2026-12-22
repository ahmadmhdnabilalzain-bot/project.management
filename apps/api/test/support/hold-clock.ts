import { afterEach, beforeEach, vi } from 'vitest';

/**
 * Holds `Date` still during each test of the surrounding `describe`; timers keep running.
 *
 * Rate limits count per clock minute. With a running clock, a test that starts just before a
 * new minute has its count start again halfway, so the last request is not refused.
 */
export function holdClockDuringEachTest(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}
