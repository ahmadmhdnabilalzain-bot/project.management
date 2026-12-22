import { describe, expect, it, vi } from 'vitest';
import { sessionHash } from '../domain/ids.js';
import { buildFlowHarness, type FlowHarness, ISSUER, signIn } from '../testing/flow-harness.js';
import { BackchannelLogoutService } from './backchannel-logout.service.js';
import { IdentityProviderUnavailableError, SessionExpiredError } from './auth-errors.js';
import { SessionRevalidationService } from './session-revalidation.service.js';

const caller = { ipHash: 'iphash-1', requestId: 'req-1' };

function setup() {
  const h = buildFlowHarness();
  const results: string[] = [];
  const service = () =>
    new SessionRevalidationService({
      store: h.store,
      sessions: h.sessions,
      oidc: h.oidc,
      dataKeys: h.dataKeys,
      audit: h.audit,
      refreshed: (result) => results.push(result),
      log: { warn: () => undefined, error: () => undefined },
      now: h.now,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms / 100)),
    });
  return { h, results, service };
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

  it('does not bring back a session that was ended during the call', async () => {
    const { h, service } = setup();
    const session = await signedIn(h);
    later(h, 270);
    h.idp.refreshDelayMs = 30;

    const pending = service().revalidate(session, caller);
    await h.sessions.revoke(session.hash, session.record, 'admin');

    await expect(pending).rejects.toMatchObject({ reason: 'admin' });
    expect(await h.sessions.find(session.hash)).toBeNull();
    // The token the provider just issued is not left alive.
    const [issued] = [...h.idp.refreshTokens.keys()];
    expect(h.idp.endedRefreshTokens).toContain(issued);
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
        log: { warn: () => undefined },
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
