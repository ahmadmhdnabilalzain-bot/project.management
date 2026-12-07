import { describe, expect, it } from 'vitest';
import type { Clock } from '../../platform/events/clock.js';
import { FixedWindowRateLimiter, NonceCache } from './replay-guards.js';

class FakeClock implements Clock {
  constructor(private ms: number) {}
  now(): Date {
    return new Date(this.ms);
  }
  advance(ms: number): void {
    this.ms += ms;
  }
}

describe('NonceCache', () => {
  it('accepts a nonce once per device and refuses a replay', () => {
    const cache = new NonceCache(new FakeClock(0), 600_000);

    expect(cache.checkAndRemember('d1', 'n1')).toBe(true);
    expect(cache.checkAndRemember('d1', 'n1')).toBe(false);
    expect(cache.checkAndRemember('d2', 'n1')).toBe(true);
  });

  it('forgets a nonce after its time to live', () => {
    const clock = new FakeClock(0);
    const cache = new NonceCache(clock, 600_000);
    cache.checkAndRemember('d1', 'n1');

    clock.advance(600_001);

    expect(cache.checkAndRemember('d1', 'n1')).toBe(true);
  });

  it('stays bounded: the oldest entry is dropped when full', () => {
    const cache = new NonceCache(new FakeClock(0), 600_000, 2);
    cache.checkAndRemember('d', 'a');
    cache.checkAndRemember('d', 'b');
    cache.checkAndRemember('d', 'c');

    expect(cache.checkAndRemember('d', 'a')).toBe(true);
    expect(cache.checkAndRemember('d', 'c')).toBe(false);
  });
});

describe('FixedWindowRateLimiter', () => {
  it('allows the limit, refuses the next, and says when to retry', () => {
    const clock = new FakeClock(0);
    const limiter = new FixedWindowRateLimiter(clock, 3);

    expect([1, 2, 3].map(() => limiter.hit('d').allowed)).toEqual([true, true, true]);
    clock.advance(10_000);
    expect(limiter.hit('d')).toEqual({ allowed: false, retryAfterSeconds: 50 });
  });

  it('opens a new window after the old one ends', () => {
    const clock = new FakeClock(0);
    const limiter = new FixedWindowRateLimiter(clock, 1);
    limiter.hit('d');

    clock.advance(60_000);

    expect(limiter.hit('d').allowed).toBe(true);
  });

  it('limits each device on its own', () => {
    const limiter = new FixedWindowRateLimiter(new FakeClock(0), 1);
    limiter.hit('d1');

    expect(limiter.hit('d1').allowed).toBe(false);
    expect(limiter.hit('d2').allowed).toBe(true);
  });
});

describe('FixedWindowRateLimiter memory bound', () => {
  it('never holds more than maxKeys keys, even when no window has expired', () => {
    const clock = { now: () => new Date(0) };
    const limiter = new FixedWindowRateLimiter(clock, 5, 60_000, 100);

    for (let index = 0; index < 10_000; index += 1) {
      limiter.hit(`key-${String(index)}`);
    }

    expect(
      (limiter as unknown as { windows: Map<string, unknown> }).windows.size,
    ).toBeLessThanOrEqual(100);
  });
});
