import { describe, expect, it } from 'vitest';
import { sessionHash } from '../domain/ids.js';
import { buildFlowHarness } from '../testing/flow-harness.js';
import { signedIn } from '../testing/step-up-flow.js';
import { BackchannelLogoutService } from './backchannel-logout.service.js';

const caller = { ipHash: 'ip-hash', requestId: 'req-1' };

async function twoOnOneProviderSession() {
  const h = buildFlowHarness();
  const old = await signedIn(h);
  const hash = sessionHash('successor');
  await h.sessions.createSuccessor(old, { ...old.record }, hash);
  return { h, old, next: { hash, record: old.record } };
}

describe('a session taken over by its successor', () => {
  // A logout token with only a provider session id can arrive before the index has moved.
  it('is still found by the provider session: the successor is ended', async () => {
    const { h, old, next } = await twoOnOneProviderSession();
    await h.sessions.takeOver(old, true);
    const backchannel = new BackchannelLogoutService({
      store: h.store,
      sessions: h.sessions,
      oidc: {
        verifyLogoutToken: () => Promise.resolve({ jti: 'j-1', sid: 'kc-1', sub: null }),
      } as unknown as typeof h.oidc,
      audit: h.audit,
      issuer: old.record.iss,
      log: { info: () => undefined, warn: () => undefined },
    });

    await backchannel.handle('token', caller);

    expect(await h.sessions.find(next.hash)).toBeNull();
  });

  // The second of two tabs writes its successor after the first has taken over.
  it('does not count towards the cap beside another successor of the same session', async () => {
    const h = buildFlowHarness({ maxSessionsPerIdentity: 1 });
    const old = await signedIn(h);
    await h.sessions.createSuccessor(old, { ...old.record }, sessionHash('first'));
    await h.sessions.takeOver(old, true);

    const evicted = await h.sessions.createSuccessor(old, { ...old.record }, sessionHash('second'));

    expect(evicted).toEqual([]);
    expect(await h.sessions.find(sessionHash('first'))).not.toBeNull();
  });

  it('is not evicted while it is being stepped up', async () => {
    const h = buildFlowHarness({ maxSessionsPerIdentity: 2 });
    const stepping = await signedIn(h);
    h.clock.nowMs += 1_000;
    const idle = await signedIn(h);
    await h.sessions.createSuccessor(stepping, { ...stepping.record }, sessionHash('next'));

    const evicted = await h.sessions.create({ ...idle.record }, sessionHash('third'));

    expect(evicted).toEqual([idle.hash]);
    expect(await h.sessions.find(stepping.hash)).not.toBeNull();
  });

  it('keeps the provider-session index that names another session', async () => {
    const { h, old, next } = await twoOnOneProviderSession();
    await h.sessions.indexProviderSession(next.record, next.hash);

    await h.sessions.destroy(old.hash, old.record);

    expect(await h.sessions.hashForProviderSession(old.record.iss, 'kc-1')).toBe(next.hash);
  });

  it('reports each eviction once when two sign-ins arrive at the cap together', async () => {
    const h = buildFlowHarness({ maxSessionsPerIdentity: 2 });
    const first = await signedIn(h);
    h.clock.nowMs += 1_000;
    await signedIn(h);

    const evicted = await Promise.all(
      ['third', 'fourth'].map((name) => h.sessions.create({ ...first.record }, sessionHash(name))),
    );

    const all = evicted.flat();
    expect(all).toContain(first.hash);
    expect(new Set(all).size).toBe(all.length);
  });
});
