import { describe, expect, it } from 'vitest';
import { InMemorySessionStore } from '../adapters/in-memory-session-store.js';
import { SessionStoreUnavailableError } from '../ports/session-store.port.js';
import { AUTH_LIMITS, RateLimitedError, RateLimiter } from './rate-limiter.js';

let nowMs = Date.UTC(2026, 11, 7, 12, 0, 10);
const build = () => {
  const store = new InMemorySessionStore(() => nowMs);
  return { store, limiter: new RateLimiter(store, () => nowMs) };
};

describe('RateLimiter', () => {
  it('allows up to the per-client limit and then refuses with a retry delay', async () => {
    const { limiter } = build();
    for (let i = 0; i < 5; i += 1) {
      await limiter.check('login', { ipHash: 'ip-a', clientId: 'c1' });
    }
    const error = await limiter
      .check('login', { ipHash: 'ip-a', clientId: 'c1' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error).toMatchObject({ status: 429, scope: 'client', retryAfterSeconds: 50 });
  });

  it('limits by address even when no client id is known', async () => {
    const { limiter } = build();
    for (let i = 0; i < AUTH_LIMITS.login.perIp; i += 1) {
      await limiter.check('login', { ipHash: 'ip-b' });
    }
    await expect(limiter.check('login', { ipHash: 'ip-b' })).rejects.toMatchObject({ scope: 'ip' });
  });

  it('counts addresses and clients separately', async () => {
    const { limiter } = build();
    for (let i = 0; i < 5; i += 1) {
      await limiter.check('login', { ipHash: 'ip-a', clientId: 'c1' });
    }
    await expect(
      limiter.check('login', { ipHash: 'ip-a', clientId: 'c2' }),
    ).resolves.toBeUndefined();
  });

  it('starts a fresh window a minute later', async () => {
    const { limiter } = build();
    for (let i = 0; i < 5; i += 1) {
      await limiter.check('login', { ipHash: 'ip-a', clientId: 'c1' });
    }
    nowMs += 60_000;
    await expect(
      limiter.check('login', { ipHash: 'ip-a', clientId: 'c1' }),
    ).resolves.toBeUndefined();
  });

  it('fails closed when the store is down', async () => {
    const { store, limiter } = build();
    store.failWith(new Error('down'));
    await expect(limiter.check('session', { ipHash: 'ip' })).rejects.toBeInstanceOf(
      SessionStoreUnavailableError,
    );
  });
});
