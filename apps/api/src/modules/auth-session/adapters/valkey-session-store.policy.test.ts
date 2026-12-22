import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import { SessionStoreUnavailableError } from '../ports/session-store.port.js';
import { ValkeySessionStore } from './valkey-session-store.js';

const storeWith = (config: () => Promise<unknown>) =>
  new ValkeySessionStore({ config } as unknown as Redis);

describe('ValkeySessionStore.assertNoEviction', () => {
  it('passes for noeviction', async () => {
    const warn = vi.fn();
    await storeWith(() => Promise.resolve(['maxmemory-policy', 'noeviction'])).assertNoEviction(
      warn,
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('fails startup for any evicting policy, naming it', async () => {
    await expect(
      storeWith(() => Promise.resolve(['maxmemory-policy', 'allkeys-lru'])).assertNoEviction(
        vi.fn(),
      ),
    ).rejects.toThrow(/allkeys-lru.*noeviction/);
  });

  it('warns, naming the risk, when the provider blocks CONFIG', async () => {
    const warn = vi.fn();
    await storeWith(() =>
      Promise.reject(new Error("ERR unknown command 'config'")),
    ).assertNoEviction(warn);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('CONFIG GET maxmemory-policy was refused'),
    );
  });

  it('warns for NOPERM, but a bare ERR is an error, not a blocked CONFIG', async () => {
    const warn = vi.fn();
    await storeWith(() =>
      Promise.reject(new Error('NOPERM this user has no permissions to run the config command')),
    ).assertNoEviction(warn);
    expect(warn).toHaveBeenCalledTimes(1);

    const other = vi.fn();
    await expect(
      storeWith(() => Promise.reject(new Error('ERR something else went wrong'))).assertNoEviction(
        other,
      ),
    ).rejects.toBeInstanceOf(SessionStoreUnavailableError);
    expect(other).not.toHaveBeenCalled();
  });

  it('treats an unreachable server as unavailable, not as a blocked CONFIG', async () => {
    await expect(
      storeWith(() => Promise.reject(new Error('connect ECONNREFUSED'))).assertNoEviction(vi.fn()),
    ).rejects.toBeInstanceOf(SessionStoreUnavailableError);
  });
});
