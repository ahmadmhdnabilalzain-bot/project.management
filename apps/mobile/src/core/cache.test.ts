import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { readThrough } from './cache';
import { MemoryStore } from './memory-store';
import { DAY_MS } from './ports';
import { OfflineError } from './session';

const words = z.array(z.string());
function setUp() {
  const store = new MemoryStore();
  const clock = { now: 10 * DAY_MS };
  const read = (ask: () => Promise<string[]>) =>
    readThrough({ store, now: () => clock.now }, 'list', words, ask);
  const offline = () => Promise.reject(new OfflineError());
  return { store, clock, read, offline };
}

describe('a list kept for a site without a signal', () => {
  it('is the last answer, marked as old, for seven days', async () => {
    const { clock, read, offline } = setUp();
    await read(() => Promise.resolve(['a']));

    clock.now += 7 * DAY_MS;
    await expect(read(offline)).resolves.toEqual({ value: ['a'], at: 10 * DAY_MS, stale: true });

    clock.now += 1;
    await expect(read(offline)).rejects.toBeInstanceOf(OfflineError);
  });

  it('is removed by a refusal, never shown in its place', async () => {
    const { store, read } = setUp();
    await read(() => Promise.resolve(['a']));

    await expect(read(() => Promise.reject(new ApiError(403, 'FORBIDDEN')))).rejects.toBeInstanceOf(
      ApiError,
    );
    expect(await store.keys('cache:')).toEqual([]);
  });
});

describe('a list kept while the server is unwell', () => {
  it.each([429, 500, 503])('is shown when the server answers %i', async (status) => {
    const { read } = setUp();
    await read(() => Promise.resolve(['a']));

    await expect(read(() => Promise.reject(new ApiError(status, 'X')))).resolves.toMatchObject({
      value: ['a'],
      stale: true,
    });
  });

  it('is removed when the sign-in is refused', async () => {
    const { store, read } = setUp();
    await read(() => Promise.resolve(['a']));

    await expect(read(() => Promise.reject(new ApiError(401, 'X')))).rejects.toBeInstanceOf(
      ApiError,
    );
    expect(await store.keys('cache:')).toEqual([]);
  });
});
