import { describe, expect, it } from 'vitest';
import type { SessionStore } from '../ports/session-store.port.js';

/**
 * Behaviour every `SessionStore` adapter must show. `make` returns a fresh, empty
 * store; `now` reads the clock the store uses (a fake for the in-memory adapter,
 * the real one for Valkey, where expiry is checked with generous margins).
 */
export function sessionStoreContract(
  name: string,
  make: () => Promise<{ store: SessionStore; now: () => number; cleanup?: () => Promise<void> }>,
): void {
  describe(`${name} satisfies the session store contract`, () => {
    const withStore = async (
      body: (store: SessionStore, now: () => number) => Promise<void>,
    ): Promise<void> => {
      const { store, now, cleanup } = await make();
      try {
        await body(store, now);
      } finally {
        await cleanup?.();
      }
    };
    const unique = (label: string): string => `${label}:${Math.random().toString(36).slice(2)}`;

    it('stores and reads a value until it expires', () =>
      withStore(async (store, now) => {
        const key = unique('k');
        await store.put(key, 'v', now() + 60_000);
        expect(await store.get(key)).toBe('v');
        expect(await store.get(unique('missing'))).toBeNull();
      }));

    it('does not return a value whose expiry has passed', () =>
      withStore(async (store, now) => {
        const key = unique('k');
        await store.put(key, 'v', now() + 150);
        await new Promise((resolve) => setTimeout(resolve, 400));
        expect(await store.get(key)).toBeNull();
      }));

    it('putIfAbsent creates once and then refuses', () =>
      withStore(async (store, now) => {
        const key = unique('k');
        expect(await store.putIfAbsent(key, 'first', now() + 60_000)).toBe(true);
        expect(await store.putIfAbsent(key, 'second', now() + 60_000)).toBe(false);
        expect(await store.get(key)).toBe('first');
      }));

    it('replaceIfUnchanged writes only over the value the caller read', () =>
      withStore(async (store, now) => {
        const key = unique('k');
        expect(await store.replaceIfUnchanged(key, 'a', 'b', now() + 60_000)).toBe(false);
        await store.put(key, 'a', now() + 60_000);
        expect(await store.replaceIfUnchanged(key, 'stale', 'b', now() + 60_000)).toBe(false);
        expect(await store.get(key)).toBe('a');
        expect(await store.replaceIfUnchanged(key, 'a', 'b', now() + 60_000)).toBe(true);
        expect(await store.get(key)).toBe('b');
      }));

    it('replaceIfExists never resurrects a deleted key', () =>
      withStore(async (store, now) => {
        const key = unique('k');
        expect(await store.replaceIfExists(key, 'x', now() + 60_000)).toBe(false);
        await store.put(key, 'a', now() + 60_000);
        expect(await store.replaceIfExists(key, 'b', now() + 60_000)).toBe(true);
        expect(await store.get(key)).toBe('b');
        await store.delete([key]);
        expect(await store.replaceIfExists(key, 'c', now() + 60_000)).toBe(false);
        expect(await store.get(key)).toBeNull();
      }));

    it('getAndDelete returns a value exactly once', () =>
      withStore(async (store, now) => {
        const key = unique('k');
        await store.put(key, 'once', now() + 60_000);
        expect(await store.getAndDelete(key)).toBe('once');
        expect(await store.getAndDelete(key)).toBeNull();
      }));

    it('delete removes several keys and counts only those that existed', () =>
      withStore(async (store, now) => {
        const a = unique('a');
        const b = unique('b');
        await store.put(a, '1', now() + 60_000);
        await store.put(b, '2', now() + 60_000);
        expect(await store.delete([a, b, unique('none')])).toBe(2);
        expect(await store.delete([])).toBe(0);
      }));

    it('keeps a set of members, removes one, and reports the rest', () =>
      withStore(async (store, now) => {
        const key = unique('set');
        await store.setAdd(key, 'a', now() + 60_000);
        await store.setAdd(key, 'b', now() + 60_000);
        await store.setAdd(key, 'a', now() + 60_000);
        expect((await store.setMembers(key)).sort()).toEqual(['a', 'b']);
        await store.setRemove(key, 'a');
        expect(await store.setMembers(key)).toEqual(['b']);
        expect(await store.setMembers(unique('none'))).toEqual([]);
      }));

    it('counts a fixed window and keeps the first expiry', () =>
      withStore(async (store, now) => {
        const key = unique('rl');
        expect(await store.incrementWindow(key, now() + 60_000)).toBe(1);
        expect(await store.incrementWindow(key, now() + 120_000)).toBe(2);
        expect(await store.incrementWindow(key, now() + 120_000)).toBe(3);
      }));

    it('caps pending logins globally and per address, and frees a slot on release', () =>
      withStore(async (store, now) => {
        const globalKey = unique('pending');
        const ipKey = unique('pending-ip');
        const reserve = (member: string, ipCap = 2, globalCap = 3) =>
          store.reservePendingLogin({
            nowMs: now(),
            member,
            expireAtMs: now() + 60_000,
            globalCap,
            ipCap,
            globalKey,
            ipKey,
          });
        expect(await reserve('m1')).toBe('reserved');
        expect(await reserve('m2')).toBe('reserved');
        expect(await reserve('m3')).toBe('ip_full');
        expect(await reserve('m3', 5, 2)).toBe('global_full');
        await store.releasePendingLogin({ member: 'm1', globalKey, ipKey });
        expect(await reserve('m3')).toBe('reserved');
      }));
  });
}
