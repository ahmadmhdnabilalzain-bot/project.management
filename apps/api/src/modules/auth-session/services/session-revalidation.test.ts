import { describe, expect, it, vi } from 'vitest';
import { sessionHash } from '../domain/ids.js';
import { storeKeys } from '../domain/keys.js';
import { buildFlowHarness, type FlowHarness, ISSUER, signIn } from '../testing/flow-harness.js';
import { BackchannelLogoutService } from './backchannel-logout.service.js';
import { IdentityProviderUnavailableError, SessionExpiredError } from './auth-errors.js';
import { SessionRevalidationService } from './session-revalidation.service.js';

const caller = { ipHash: 'iphash-1', requestId: 'req-1' };

function setup() {
  const h = buildFlowHarness();
  const results: string[] = [];
  const warnings: Record<string, unknown>[] = [];
  const service = () =>
    new SessionRevalidationService({
      store: h.store,
      sessions: h.sessions,
      oidc: h.oidc,
      dataKeys: h.dataKeys,
      audit: h.audit,
      refreshed: (result) => results.push(result),
      log: { warn: (fields) => warnings.push(fields), error: () => undefined },
      now: h.now,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms / 100)),
    });
  return { h, results, warnings, service };
}

async function signedIn(h: FlowHarness) {
  const { sessionId } = await signIn(h, 'sara', ['6f7f0f3e-0000-4000-8000-00000000000a']);
  const hash = sessionHash(sessionId);
  const record = await h.sessions.find(hash);
  if (record === null) throw new Error('no session');
  return { sessionId, hash, record };
}

const refreshCalls = (h: FlowHarness) =>
  h.idp.requests.filter((r) => r.body?.get('grant_type') === 'refresh_token').length;

const later = (h: FlowHarness, seconds: number) => {
  h.clock.nowMs += seconds * 1000;
};

describe('session revalidation (ADR-0011 D5)', () => {
  it('asks nothing of the provider while the access token is fresh', async () => {
    const { h, service } = setup();
    const session = await signedIn(h);
    later(h, 269);

    await service().revalidate(session, caller);

    expect(refreshCalls(h)).toBe(0);
  });

  it('refreshes 30 seconds before expiry, stores the rotated token and bumps the revision', async () => {
    const { h, service, results } = setup();
    const session = await signedIn(h);
    later(h, 270);

    const record = await service().revalidate(session, caller);

    expect(record.rev).toBe(1);
    expect(record.nextRevalidateAt).toBe(h.clock.nowMs + 270_000);
    expect(record.refreshTokenEnc.ct).not.toBe(session.record.refreshTokenEnc.ct);
    expect(await h.sessions.find(session.hash)).toEqual(record);
    expect(results).toEqual(['ok']);
    // Signing in is not repeated by a refresh.
    expect(record.authTime).toBe(session.record.authTime);
  });

  it('uses each rotated token once over a whole session', async () => {
    const { h, service } = setup();
    let session = await signedIn(h);
    for (let round = 0; round < 3; round += 1) {
      later(h, 270);
      session = { ...session, record: await service().revalidate(session, caller) };
    }

    expect(refreshCalls(h)).toBe(3);
    expect(session.record.rev).toBe(3);
  });

  it('calls the provider once for two requests at the same moment', async () => {
    const { h, service } = setup();
    const session = await signedIn(h);
    later(h, 600);
    h.idp.refreshDelayMs = 30;

    const [first, second] = await Promise.all([
      service().revalidate(session, caller),
      service().revalidate(session, caller),
    ]);

    expect(refreshCalls(h)).toBe(1);
    expect([first.rev, second.rev]).toEqual([1, 1]);
  });

  it('keeps what another request wrote while the provider answered', async () => {
    const { h, service } = setup();
    const session = await signedIn(h);
    later(h, 270);
    h.idp.refreshDelayMs = 30;
    const company = '6f7f0f3e-0000-4000-8000-000000000001';

    const [record] = await Promise.all([
      service().revalidate(session, caller),
      h.sessions.chooseOrganisation(session.hash, company),
    ]);

    expect(record).toMatchObject({ rev: 1, activeOrganisationId: company });
    expect((await h.sessions.find(session.hash))?.activeOrganisationId).toBe(company);
  });

  it('ends the session when the provider refuses the token', async () => {
    const { h, service, results } = setup();
    const session = await signedIn(h);
    h.idp.revokeAllRefreshTokens();
    later(h, 270);

    await expect(service().revalidate(session, caller)).rejects.toBeInstanceOf(SessionExpiredError);

    expect(await h.sessions.find(session.hash)).toBeNull();
    expect(results).toEqual(['invalid_grant']);
    expect(h.events.at(-1)).toMatchObject({
      name: 'auth.refresh.failure',
      detail: { reason: 'invalid_grant' },
    });
  });

  it.each(['down', 'server_error'] as const)(
    'keeps the session while the access token still holds and the provider is %s',
    async (failure) => {
      const { h, service, results } = setup();
      const session = await signedIn(h);
      h.idp.failRefreshWith = failure;
      later(h, 280);

      const record = await service().revalidate(session, caller);

      expect(record.rev).toBe(0);
      expect(results).toEqual(['unavailable']);
      expect(await h.sessions.find(session.hash)).not.toBeNull();
    },
  );

  it('answers 503 once the access token has expired, without ending the session', async () => {
    const { h, service } = setup();
    const session = await signedIn(h);
    h.idp.failRefreshWith = 'down';
    later(h, 301);

    await expect(service().revalidate(session, caller)).rejects.toBeInstanceOf(
      IdentityProviderUnavailableError,
    );
    // Soon after, without another call to a provider that just failed.
    const again = await h.sessions.find(session.hash);
    if (again === null) throw new Error('session gone');
    await expect(
      service().revalidate({ ...session, record: again }, caller),
    ).rejects.toBeInstanceOf(IdentityProviderUnavailableError);
    expect(refreshCalls(h)).toBe(1);

    h.idp.failRefreshWith = null;
    later(h, 11);
    const back = await h.sessions.find(session.hash);
    if (back === null) throw new Error('session gone');
    expect((await service().revalidate({ ...session, record: back }, caller)).rev).toBe(1);
  });

  /** A refresh whose answer is on the way: whatever happens before `release` happens during the call. */
  async function inFlight() {
    const context = setup();
    const session = await signedIn(context.h);
    later(context.h, 270);
    const held = context.h.idp.holdRefresh();
    const pending = context.service().revalidate(session, caller);
    pending.catch(() => undefined);
    await held.arrived;
    const [issued = ''] = [...context.h.idp.refreshTokens.keys()];
    return { ...context, session, pending, release: held.release, issued };
  }

  it('ends the token issued to a session that was ended during the call, and stays ended', async () => {
    const { h, session, pending, release, issued } = await inFlight();
    await h.sessions.revoke(session.hash, session.record, 'admin');
    release();

    await expect(pending).rejects.toMatchObject({ reason: 'admin' });
    expect(await h.sessions.find(session.hash)).toBeNull();
    expect(h.idp.endedRefreshTokens).toContain(issued);
  });

  it('leaves that token alone while another session lives on the same provider session', async () => {
    const { h, session, pending, release, issued } = await inFlight();
    await h.sessions.create(session.record, 'another-session-hash');
    await h.sessions.revoke(session.hash, session.record, 'admin');
    release();

    await expect(pending).rejects.toMatchObject({ reason: 'admin' });
    expect(h.idp.endedRefreshTokens).not.toContain(issued);
  });

  it('leaves the provider session to the sign-in that replaced this one during the call', async () => {
    const { h, session, pending, release, issued } = await inFlight();
    const start = await h.flow.start({ returnTo: undefined, transactionCookieCount: 0 }, caller);
    const url = new URL(start.redirectUrl);
    const code = h.idp.issueCode({
      sub: session.record.sub,
      sid: session.record.kcSid ?? '',
      nonce: url.searchParams.get('nonce') ?? '',
      challenge: url.searchParams.get('code_challenge') ?? '',
    });
    // The callback ends the old session before it creates the new one: answer in between.
    const create = h.sessions.create.bind(h.sessions);
    vi.spyOn(h.sessions, 'create').mockImplementationOnce(async (...args) => {
      release();
      await pending.catch(() => undefined);
      return create(...args);
    });

    await h.flow.callback(
      {
        query: { code, state: url.searchParams.get('state') ?? '' },
        cookies: new Map([[start.txCookie.name, start.txCookie.value]]),
        oldSessionId: session.sessionId,
        userAgentLabel: 'Chrome on Linux',
      },
      caller,
    );

    await expect(pending).rejects.toThrow();
    expect(h.idp.endedRefreshTokens).not.toContain(issued);
  });

  it('writes nothing over a session another rotation has moved on', async () => {
    const { h, session, pending, release } = await inFlight();
    const newer = await h.sessions.amend(session.hash, (r) => ({ ...r, rev: r.rev + 1 }));
    release();

    expect(await pending).toEqual(newer);
    expect(await h.sessions.find(session.hash)).toEqual(newer);
  });

  it('keeps a session that was rotated while its own refresh was being refused', async () => {
    const { h, service } = setup();
    const session = await signedIn(h);
    h.idp.revokeAllRefreshTokens();
    later(h, 270);
    const held = h.idp.holdRefresh();
    const pending = service().revalidate(session, caller);
    await held.arrived;
    const newer = await h.sessions.amend(session.hash, (r) => ({ ...r, rev: r.rev + 1 }));
    held.release();

    expect(await pending).toEqual(newer);
    expect(await h.sessions.find(session.hash)).not.toBeNull();
  });

  it('looks again under the lock before spending the token', async () => {
    const { h, service } = setup();
    const session = await signedIn(h);
    later(h, 270);
    const acquire = h.store.putIfAbsent.bind(h.store);
    vi.spyOn(h.store, 'putIfAbsent').mockImplementationOnce(async (...args) => {
      // Another request finished between this one's last look and its taking the lock.
      await h.sessions.amend(session.hash, (r) => ({ ...r, nextRevalidateAt: h.now() + 1_000 }));
      return acquire(...args);
    });

    await service().revalidate(session, caller);

    expect(refreshCalls(h)).toBe(0);
  });

  it('deletes only its own lock', async () => {
    const { h, session, pending, release } = await inFlight();
    const lock = storeKeys.refreshLock(session.hash);
    await h.store.put(lock, 'someone-else', h.now() + 15_000);
    release();
    await pending;

    expect(await h.store.get(lock)).toBe('someone-else');
  });

  it('gives the data key first, so that a key failure cannot lose a new token', async () => {
    const { h, service } = setup();
    const session = await signedIn(h);
    later(h, 270);
    vi.spyOn(h.dataKeys, 'activeKey').mockRejectedValue(new Error('key store down'));

    await expect(service().revalidate(session, caller)).rejects.toThrow('key store down');
    expect(refreshCalls(h)).toBe(0);
  });

  it('answers every request of a refused session the same way', async () => {
    const { h, service } = setup();
    const session = await signedIn(h);
    h.idp.revokeAllRefreshTokens();
    later(h, 270);
    h.idp.refreshDelayMs = 20;

    const outcomes = await Promise.allSettled(
      [1, 2, 3].map(() => service().revalidate(session, caller)),
    );

    for (const outcome of outcomes) {
      expect(outcome).toMatchObject({ status: 'rejected', reason: { limit: 'provider' } });
    }
    expect(await h.sessions.revocationReason(session.hash)).toBe('provider');
  });

  it('records an outage once per session while it lasts, with the tenant and the user', async () => {
    const { h, service } = setup();
    const session = await signedIn(h);
    h.idp.failRefreshWith = 'server_error';
    later(h, 270);
    for (let i = 0; i < 3; i += 1) {
      await service().revalidate(session, caller);
      later(h, 11);
    }

    const failures = h.events.filter((e) => e.name === 'auth.refresh.failure');
    expect(refreshCalls(h)).toBe(3);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      tenantId: session.record.activeTenantId,
      userId: session.record.userId,
    });
  });

  it('logs what the provider answered when a refresh fails, and never the body', async () => {
    const { h, service, warnings } = setup();
    const session = await signedIn(h);
    h.idp.failRefreshWith = 'server_error';
    later(h, 270);

    await service().revalidate(session, caller);

    expect(warnings).toEqual([
      expect.objectContaining({ status: 503, providerError: 'server_error' }),
    ]);
  });

  it('sends the refresh token to no redirect target', async () => {
    const { h, service } = setup();
    const session = await signedIn(h);
    later(h, 270);
    await service().revalidate(session, caller);

    expect(h.idp.requests.at(-1)).toMatchObject({ redirect: 'error' });
  });

  it('keeps the session when the key for its token cannot be fetched just now', async () => {
    const { h, service } = setup();
    const session = await signedIn(h);
    later(h, 270);
    const keyFor = vi.spyOn(h.dataKeys, 'keyFor').mockRejectedValue(new Error('key store down'));

    await expect(service().revalidate(session, caller)).rejects.toThrow('key store down');

    expect(await h.sessions.find(session.hash)).not.toBeNull();
    keyFor.mockRestore();
    expect((await service().revalidate(session, caller)).rev).toBe(1);
  });

  it.each([
    [
      'its key is gone',
      (h: FlowHarness) => vi.spyOn(h.dataKeys, 'keyFor').mockResolvedValue(undefined),
    ],
    [
      'it does not decrypt',
      (h: FlowHarness) => vi.spyOn(h.dataKeys, 'keyFor').mockResolvedValue(Buffer.alloc(32, 1)),
    ],
  ])('ends a session whose refresh token is unreadable because %s', async (_name, breakKey) => {
    const { h, service } = setup();
    const session = await signedIn(h);
    later(h, 270);
    breakKey(h);

    await expect(service().revalidate(session, caller)).rejects.toMatchObject({
      reason: 'key_missing',
    });

    expect(await h.sessions.find(session.hash)).toBeNull();
  });

  // Back-channel logout against a refresh of the same session: it must stay ended either way.
  describe('and a back-channel logout of the same session', () => {
    const logout = (h: FlowHarness, sid: string) =>
      new BackchannelLogoutService({
        store: h.store,
        sessions: h.sessions,
        oidc: h.oidc,
        audit: h.audit,
        issuer: ISSUER,
        log: { info: () => undefined, warn: () => undefined },
        now: h.now,
      }).handle(h.idp.logoutToken({ sid }), caller);

    const ended = async (h: FlowHarness, hash: string) => {
      expect(await h.sessions.find(hash)).toBeNull();
      expect(await h.sessions.revocationReason(hash)).toBe('backchannel');
    };

    it('stays ended when the logout arrives while the provider is answering', async () => {
      const { h, service } = setup();
      const session = await signedIn(h);
      later(h, 270);
      h.idp.refreshDelayMs = 30;

      const pending = service().revalidate(session, caller);
      pending.catch(() => undefined);
      expect(await logout(h, session.record.kcSid ?? '')).toBe(true);

      await expect(pending).rejects.toMatchObject({ reason: 'backchannel' });
      await ended(h, session.hash);
    });

    it('stays ended when the logout lands between the read and the write of the rotation', async () => {
      const { h, service } = setup();
      const session = await signedIn(h);
      later(h, 270);
      const write = h.store.replaceIfUnchanged.bind(h.store);
      vi.spyOn(h.store, 'replaceIfUnchanged').mockImplementationOnce(async (...args) => {
        await logout(h, session.record.kcSid ?? '');
        return write(...args);
      });

      await expect(service().revalidate(session, caller)).rejects.toMatchObject({
        reason: 'backchannel',
      });
      await ended(h, session.hash);
    });

    it('asks the provider nothing when the logout came first', async () => {
      const { h, service } = setup();
      const session = await signedIn(h);
      later(h, 270);
      await logout(h, session.record.kcSid ?? '');

      await expect(service().revalidate(session, caller)).rejects.toMatchObject({
        reason: 'backchannel',
      });
      expect(refreshCalls(h)).toBe(0);
      await ended(h, session.hash);
    });
  });
});
