import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { InMemorySessionStore } from '../adapters/in-memory-session-store.js';
import { sessionHash, sessionRefOf } from '../domain/ids.js';
import { storeKeys } from '../domain/keys.js';
import type { SessionRecord } from '../domain/session-record.js';
import { SessionStoreUnavailableError } from '../ports/session-store.port.js';
import { SessionService } from './session.service.js';

let nowMs = Date.UTC(2026, 11, 7, 12, 0, 0);
const limits = { idleSeconds: 1800, absoluteSeconds: 43_200, maxSessionsPerIdentity: 5 };

const build = (storeClock: () => number = () => nowMs) => {
  const store = new InMemorySessionStore(storeClock);
  return { store, service: new SessionService(store, limits, () => nowMs) };
};

/** A store whose TTL never fires, to prove the application enforces both limits itself (ADR-0011 D2). */
const storeThatNeverExpires = () => 0;

const sub = 'sub-1';
let counter = 0;
function record(overrides: Partial<SessionRecord> = {}): SessionRecord {
  counter += 1;
  return {
    v: 1,
    identityId: randomUUID(),
    activeTenantId: null,
    activeProjectId: null,
    userId: null,
    iss: 'https://idp.example.test/realms/pm',
    sub,
    kcSid: `kc-${String(counter)}`,
    createdAt: nowMs + counter,
    lastSeenAt: nowMs,
    absoluteExpiresAt: nowMs + limits.absoluteSeconds * 1000,
    authTime: nowMs,
    acr: '1',
    rev: 0,
    nextRevalidateAt: nowMs + 300_000,
    deviceLabel: 'Chrome on Linux',
    ipHash: 'ip',
    refreshTokenEnc: { kid: randomUUID(), iv: 'iv', tag: 'tag', ct: 'ct' },
    ...overrides,
  };
}

async function signIn(service: SessionService, overrides: Partial<SessionRecord> = {}) {
  const id = `sid-${randomUUID()}`;
  const rec = record(overrides);
  const evicted = await service.create(rec, sessionHash(id));
  return { id, hash: sessionHash(id), rec, evicted };
}

/** Runs `other` once, right after the next read of the session record: another request in between. */
function interleave(store: InMemorySessionStore, key: string, other: () => Promise<unknown>) {
  const get = store.get.bind(store);
  let pending = true;
  store.get = async (asked: string) => {
    const value = await get(asked);
    if (pending && asked === key) {
      pending = false;
      await other();
    }
    return value;
  };
}

describe('two requests writing one session', () => {
  const company = '0f8fad5b-d9cb-469f-a165-70867728950e';

  it('keeps a company choice made while another request refreshes the idle timer', async () => {
    const { store, service } = build();
    const { id, hash } = await signIn(service);
    nowMs += 120_000;
    interleave(store, storeKeys.session(hash), () => service.chooseOrganisation(hash, company));

    expect((await service.resolve(id)).kind).toBe('active');

    expect((await service.find(hash))?.activeOrganisationId).toBe(company);
  });

  it('does not report a choice on a session that was ended meanwhile', async () => {
    const { store, service } = build();
    const { hash, rec } = await signIn(service);
    interleave(store, storeKeys.session(hash), () => service.revoke(hash, rec, 'admin'));

    expect(await service.chooseOrganisation(hash, company)).toBe(false);
    expect(await service.find(hash)).toBeNull();
  });
});

describe('SessionService', () => {
  it('stores a session and its two indexes with the store-side deadline', async () => {
    const { store, service } = build();
    const { id, hash, rec } = await signIn(service);

    expect(await store.get(storeKeys.session(hash))).not.toBeNull();
    expect(await store.get(storeKeys.kcSession(rec.iss, rec.kcSid ?? ''))).toBe(hash);
    expect(await store.setMembers(storeKeys.userSessions(rec.iss, rec.sub))).toEqual([hash]);
    expect(await service.resolve(id)).toMatchObject({ kind: 'active', hash });
    expect(service.expiresAtMs(rec)).toBe(nowMs + 1800_000);
  });

  it('lets the store expire an idle session on its own, which reads as no session', async () => {
    const { service } = build();
    const { id } = await signIn(service);
    nowMs += 1800_000;

    expect(await service.resolve(id)).toEqual({ kind: 'none' });
    nowMs -= 1800_000;
  });

  it('never extends a session past its absolute deadline', () => {
    const { service } = build();
    const rec = record({ absoluteExpiresAt: nowMs + 60_000 });
    expect(service.expiresAtMs(rec)).toBe(nowMs + 60_000);
  });

  it('reports no session for an unknown id', async () => {
    const { service } = build();
    expect(await service.resolve('missing')).toEqual({ kind: 'none' });
  });

  it('expires an idle session and removes it', async () => {
    const { store, service } = build(storeThatNeverExpires);
    const { id, hash } = await signIn(service);
    nowMs += 1800_000;

    expect(await service.resolve(id)).toMatchObject({ kind: 'expired', limit: 'idle' });
    expect(await store.get(storeKeys.session(hash))).toBeNull();
    nowMs -= 1800_000;
  });

  it('expires at the absolute limit even when the user is active', async () => {
    const { service } = build(storeThatNeverExpires);
    const rec = record({ lastSeenAt: nowMs, absoluteExpiresAt: nowMs + 120_000 });
    const id = 'sid-abs';
    await service.create(rec, sessionHash(id));
    nowMs += 120_000;

    expect(await service.resolve(id)).toMatchObject({ kind: 'expired', limit: 'absolute' });
    nowMs -= 120_000;
  });

  it('touches at most once a minute and keeps the deadline moving', async () => {
    const { store, service } = build();
    const { id, hash } = await signIn(service);

    nowMs += 30_000;
    const early = await service.resolve(id);
    expect(early.kind === 'active' && early.record.lastSeenAt).toBe(nowMs - 30_000);

    nowMs += 31_000;
    const later = await service.resolve(id);
    expect(later.kind === 'active' && later.record.lastSeenAt).toBe(nowMs);
    expect(JSON.parse((await store.get(storeKeys.session(hash))) ?? '{}')).toMatchObject({
      lastSeenAt: nowMs,
    });
    nowMs -= 61_000;
  });

  it('leaves the idle timer alone for a request the person did not make', async () => {
    const { store, service } = build(storeThatNeverExpires);
    const { id, hash, rec } = await signIn(service);
    const signedInAt = nowMs;

    nowMs += 1799_000;
    expect(await service.resolve(id, { isBackground: true })).toMatchObject({
      kind: 'active',
      record: { lastSeenAt: rec.lastSeenAt },
    });
    nowMs += 1000;
    expect(await service.resolve(id, { isBackground: true })).toMatchObject({
      kind: 'expired',
      limit: 'idle',
    });
    expect(await store.get(storeKeys.session(hash))).toBeNull();
    nowMs = signedInAt;
  });

  it('does not resurrect a session destroyed before a late touch lands', async () => {
    const { store, service } = build();
    const { id, hash, rec } = await signIn(service);
    nowMs += 61_000;
    await service.destroy(hash, rec);

    expect(await service.resolve(id)).toEqual({ kind: 'none' });
    expect(await store.get(storeKeys.session(hash))).toBeNull();
    nowMs -= 61_000;
  });

  it('destroys the record and both index entries, and is safe to repeat', async () => {
    const { store, service } = build();
    const { hash, rec } = await signIn(service);

    await service.destroy(hash, rec);
    await service.destroy(hash, rec);

    expect(await store.get(storeKeys.kcSession(rec.iss, rec.kcSid ?? ''))).toBeNull();
    expect(await store.setMembers(storeKeys.userSessions(rec.iss, rec.sub))).toEqual([]);
  });

  it('distrusts a stored record that fails its schema', async () => {
    const { store, service } = build();
    const hash = sessionHash('sid-bad');
    await store.put(storeKeys.session(hash), '{"v":1}', nowMs + 60_000);

    expect(await service.resolve('sid-bad')).toEqual({ kind: 'none' });
    expect(await store.get(storeKeys.session(hash))).toBeNull();
  });

  describe('the cap of 5 sessions per identity', () => {
    it('evicts the oldest, never the one just written, and tells the evicted browser why', async () => {
      const { service } = build();
      const first = await signIn(service);
      for (let i = 0; i < 4; i += 1) {
        await signIn(service);
      }
      const sixth = await signIn(service);

      expect(sixth.evicted).toEqual([first.hash]);
      expect(await service.resolve(first.id)).toEqual({ kind: 'revoked', reason: 'cap_exceeded' });
      expect(await service.resolve(sixth.id)).toMatchObject({ kind: 'active' });
      expect(await service.listFor(sixth.rec)).toHaveLength(5);
    });

    it('does not evict the new session even when it looks the oldest (a step-up keeps createdAt)', async () => {
      const { service } = build();
      for (let i = 0; i < 5; i += 1) {
        await signIn(service);
      }
      const stepUp = await signIn(service, { createdAt: 1 });

      expect(await service.resolve(stepUp.id)).toMatchObject({ kind: 'active' });
      expect(stepUp.evicted).toHaveLength(1);
      expect(stepUp.evicted).not.toContain(stepUp.hash);
    });

    it('counts per identity, not globally', async () => {
      const { service } = build();
      for (let i = 0; i < 5; i += 1) {
        await signIn(service);
      }
      const other = await signIn(service, { sub: 'someone-else' });
      expect(other.evicted).toEqual([]);
    });

    it('ignores index entries whose record is gone when counting', async () => {
      const { store, service } = build();
      const rec = record();
      for (let i = 0; i < 4; i += 1) {
        await signIn(service);
      }
      await store.setAdd(storeKeys.userSessions(rec.iss, rec.sub), 'ghost', nowMs + 60_000);

      const fifth = await signIn(service);
      expect(fifth.evicted).toEqual([]);
      expect(await store.setMembers(storeKeys.userSessions(rec.iss, rec.sub))).not.toContain(
        'ghost',
      );
    });
  });

  describe('device list', () => {
    it('lists sessions oldest first with opaque handles', async () => {
      const { service } = build();
      const a = await signIn(service);
      const b = await signIn(service);

      const list = await service.listFor(a.rec);
      expect(list.map((e) => e.hash)).toEqual([a.hash, b.hash]);
      expect(list[0]?.sessionRef).toBe(sessionRefOf(a.hash));
    });

    it("revokes one other session but not the current one, and not another user's", async () => {
      const { service } = build();
      const a = await signIn(service);
      const b = await signIn(service);
      const stranger = await signIn(service, { sub: 'stranger' });

      const current = { hash: a.hash, record: a.rec };
      expect(await service.revokeOne(current, sessionRefOf(a.hash), 'device_list')).toBe(false);
      expect(await service.revokeOne(current, sessionRefOf(stranger.hash), 'device_list')).toBe(
        false,
      );
      expect(await service.revokeOne(current, sessionRefOf(b.hash), 'device_list')).toBe(true);
      expect(await service.resolve(b.id)).toEqual({ kind: 'revoked', reason: 'device_list' });
      expect(await service.resolve(stranger.id)).toMatchObject({ kind: 'active' });
    });

    it('revokes all other sessions and keeps the current one', async () => {
      const { service } = build();
      const a = await signIn(service);
      await signIn(service);
      await signIn(service);

      expect(await service.revokeOthers({ hash: a.hash, record: a.rec }, 'device_list')).toBe(2);
      expect(await service.listFor(a.rec)).toHaveLength(1);
      expect(await service.resolve(a.id)).toMatchObject({ kind: 'active' });
    });
  });

  it('propagates a store failure instead of reporting no session', async () => {
    const { store, service } = build();
    store.failWith(new Error('down'));
    await expect(service.resolve('anything')).rejects.toBeInstanceOf(SessionStoreUnavailableError);
  });

  it('does not revive a session that is revoked between the read and the idle touch', async () => {
    const { store, service } = build();
    const { id, hash } = await signIn(service);
    const read = store.get.bind(store);
    vi.spyOn(store, 'get').mockImplementationOnce(async (key) => {
      const value = await read(key);
      await store.delete([key]);
      return value;
    });
    nowMs += 61_000;

    await service.resolve(id);

    expect(await store.get(storeKeys.session(hash))).toBeNull();
  });
});
