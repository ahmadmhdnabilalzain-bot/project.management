import { describe, expect, it } from 'vitest';
import type { Clock } from '../../platform/events/clock.js';
import { FixedWindowRateLimiter, ReplayCache } from './replay-guards.js';

class FakeClock implements Clock {
  constructor(private ms: number) {}
  now(): Date {
    return new Date(this.ms);
  }
  advance(ms: number): void {
    this.ms += ms;
  }
}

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

describe('FixedWindowRateLimiter eviction', () => {
  const keys = (limiter: FixedWindowRateLimiter): string[] => [
    ...(limiter as unknown as { windows: Map<string, unknown> }).windows.keys(),
  ];

  it('evicts by window age, not by when the key was first seen', () => {
    const clock = new FakeClock(0);
    const limiter = new FixedWindowRateLimiter(clock, 5, 60_000, 3);
    limiter.hit('old');
    clock.advance(30_000);
    limiter.hit('middle');
    clock.advance(30_000);
    limiter.hit('old'); // a new window: now the youngest
    limiter.hit('x');

    limiter.hit('new');

    expect(keys(limiter)).toEqual(['old', 'x', 'new']);
  });

  it('sweeps expired windows at most once per interval', () => {
    const clock = new FakeClock(0);
    const limiter = new FixedWindowRateLimiter(clock, 5, 1_000, 100);
    limiter.hit('a');
    clock.advance(1_500);
    limiter.hit('b');
    expect(keys(limiter)).toEqual(['b']);
  });
});

describe('ReplayCache', () => {
  const first = <T>(cache: ReplayCache<T>, key: string) => {
    const claim = cache.claim(key);
    if (claim.kind !== 'first') {
      throw new Error(`expected a first claim of ${key}`);
    }
    return claim;
  };

  it('answers a repeated key until the entry expires', async () => {
    const clock = new FakeClock(0);
    const cache = new ReplayCache<string>(clock, 1_000, 10);
    first(cache, 'a').settle('answer');

    const again = cache.claim('a');
    expect(again.kind === 'replay' && (await again.answer)).toBe('answer');
    clock.advance(1_000);
    expect(cache.claim('a').kind).toBe('first');
  });

  it('never holds more than its capacity: the oldest goes first', () => {
    const cache = new ReplayCache<string>(new FakeClock(0), 1_000, 2);
    for (const key of ['a', 'b', 'c']) {
      first(cache, key).settle(key);
    }

    expect(cache.claim('c').kind).toBe('replay');
    expect(cache.claim('a').kind).toBe('first');
  });

  it('forgets a released key and fails whoever was waiting', async () => {
    const cache = new ReplayCache<string>(new FakeClock(0), 1_000, 10);
    const claim = first(cache, 'a');
    const waiting = cache.claim('a');

    claim.release(new Error('rolled back'));

    await expect(waiting.kind === 'replay' ? waiting.answer : null).rejects.toThrow('rolled back');
    expect(cache.claim('a').kind).toBe('first');
  });
});
