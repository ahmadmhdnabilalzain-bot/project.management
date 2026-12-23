import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '../domain/ids.js';
import { storeKeys } from '../domain/keys.js';
import { SessionStoreUnavailableError } from '../ports/session-store.port.js';
import { buildFlowHarness, type FlowHarness } from '../testing/flow-harness.js';
import { LoginBusyError, PENDING_PER_IP } from './auth-flow.service.js';
import { RateLimitedError } from './rate-limiter.js';

const caller = { ipHash: 'iphash-1', requestId: 'req-1' };
const label = 'Chrome on Linux';

/** Runs the browser's side of a login: start, authenticate at the IdP, return with the code. */
async function beginLogin(h: FlowHarness, returnTo?: string) {
  const start = await h.flow.start({ returnTo, transactionCookieCount: 0 }, caller);
  const url = new URL(start.redirectUrl);
  const state = url.searchParams.get('state') ?? '';
  const nonce = url.searchParams.get('nonce') ?? '';
  const challenge = url.searchParams.get('code_challenge') ?? '';
  const cookies = new Map([[start.txCookie.name, start.txCookie.value]]);
  return { start, url, state, nonce, challenge, cookies };
}

async function signIn(h: FlowHarness, subject: string, tenants: string[], returnTo?: string) {
  if (!h.identities.identityBySubject.has(`https://idp.example.test/realms/pm|${subject}`)) {
    h.identities.link(subject, tenants);
  }
  const begun = await beginLogin(h, returnTo);
  const code = h.idp.issueCode({ sub: subject, nonce: begun.nonce, challenge: begun.challenge });
  const result = await h.flow.callback(
    {
      query: { code, state: begun.state },
      cookies: begun.cookies,
      oldSessionId: undefined,
      userAgentLabel: label,
    },
    caller,
  );
  return { begun, code, result };
}

describe('AuthFlowService.start', () => {
  it('creates a transaction, a bound cookie and a PKCE redirect, and creates no session', async () => {
    const h = buildFlowHarness();
    const { start, url, state, cookies } = await beginLogin(h, '/projects/1');

    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.example.test/api/auth/callback');
    expect(start.txCookie.name).toBe(`__Host-pm_tx_${sha256Hex(state).slice(0, 16)}`);
    const stored = await h.store.get(
      storeKeys.loginTransaction(sha256Hex(cookies.get(start.txCookie.name) ?? '')),
    );
    const tx = JSON.parse(stored ?? '{}') as {
      state?: string;
      returnTo?: string;
      codeVerifier?: string;
    };
    expect(tx).toMatchObject({ state, returnTo: '/projects/1' });
    expect(h.events.map((e) => e.name)).toEqual(['auth.login.started']);
    expect(
      createHash('sha256')
        .update(tx.codeVerifier ?? '')
        .digest('base64url'),
    ).toBe(url.searchParams.get('code_challenge'));
  });

  it('replaces an unsafe return_to with the root', async () => {
    const h = buildFlowHarness();
    const { start, cookies } = await beginLogin(h, 'https://evil.example.test/');
    const stored = await h.store.get(
      storeKeys.loginTransaction(sha256Hex(cookies.get(start.txCookie.name) ?? '')),
    );
    expect((JSON.parse(stored ?? '{}') as { returnTo?: string }).returnTo).toBe('/');
  });

  it('refuses a sixth transaction cookie with 429', async () => {
    const h = buildFlowHarness();
    await expect(
      h.flow.start({ returnTo: undefined, transactionCookieCount: 5 }, caller),
    ).rejects.toBeInstanceOf(RateLimitedError);
  });

  it('answers LOGIN_BUSY when the per-address pending cap is reached', async () => {
    const h = buildFlowHarness();
    for (let i = 0; i < PENDING_PER_IP; i += 1) {
      await h.flow.start({ returnTo: undefined, transactionCookieCount: 0 }, caller);
    }
    await expect(
      h.flow.start({ returnTo: undefined, transactionCookieCount: 0 }, caller),
    ).rejects.toBeInstanceOf(LoginBusyError);
  });

  it('answers LOGIN_BUSY when the global cap is reached', async () => {
    const h = buildFlowHarness({ maxPendingLoginTransactions: 2 });
    await h.flow.start({ returnTo: undefined, transactionCookieCount: 0 }, { ipHash: 'a' });
    await h.flow.start({ returnTo: undefined, transactionCookieCount: 0 }, { ipHash: 'b' });
    await expect(
      h.flow.start({ returnTo: undefined, transactionCookieCount: 0 }, { ipHash: 'c' }),
    ).rejects.toBeInstanceOf(LoginBusyError);
  });

  it('fails with 503 and releases its reservation when the store is down', async () => {
    const h = buildFlowHarness({ maxPendingLoginTransactions: 1 });
    const start = () => h.flow.start({ returnTo: undefined, transactionCookieCount: 0 }, caller);
    // Only the write that follows the reservation fails, so the reservation has been made.
    vi.spyOn(h.store, 'put').mockRejectedValueOnce(new SessionStoreUnavailableError());

    await expect(start()).rejects.toBeInstanceOf(SessionStoreUnavailableError);

    // With room for one pending login, this is refused unless the reservation was given back.
    await expect(start()).resolves.toBeDefined();
  });
});

describe('AuthFlowService.callback', () => {
  it('creates a session for a linked identity with one tenant and redirects to return_to', async () => {
    const h = buildFlowHarness();
    const tenant = randomUUID();
    const { result } = await signIn(h, 'sub-1', [tenant], '/dashboard');

    expect(result).toMatchObject({ ok: true, redirectTo: '/dashboard' });
    if (!result.ok) {
      return;
    }
    const resolved = await h.sessions.resolve(result.sessionId);
    expect(resolved.kind).toBe('active');
    if (resolved.kind === 'active') {
      expect(resolved.record).toMatchObject({
        activeTenantId: tenant,
        sub: 'sub-1',
        deviceLabel: label,
      });
      expect(resolved.record.userId).not.toBeNull();
      expect(JSON.stringify(resolved.record)).not.toContain('rt-');
    }
    expect(h.events.map((e) => e.name)).toContain('auth.login.success');
  });

  it('starts with no active tenant when the identity belongs to several', async () => {
    const h = buildFlowHarness();
    const { result } = await signIn(h, 'sub-2', [randomUUID(), randomUUID()]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const resolved = await h.sessions.resolve(result.sessionId);
      expect(resolved.kind === 'active' && resolved.record.activeTenantId).toBeNull();
    }
  });

  it('consumes the transaction: a replayed callback fails', async () => {
    const h = buildFlowHarness();
    h.identities.link('sub-3', [randomUUID()]);
    const begun = await beginLogin(h);
    const code = h.idp.issueCode({ sub: 'sub-3', nonce: begun.nonce, challenge: begun.challenge });
    const input = {
      query: { code, state: begun.state },
      cookies: begun.cookies,
      oldSessionId: undefined,
      userAgentLabel: label,
    };

    expect((await h.flow.callback(input, caller)).ok).toBe(true);
    expect(await h.flow.callback(input, caller)).toMatchObject({
      ok: false,
      code: 'LOGIN_TRANSACTION_INVALID',
    });
  });

  it.each([
    ['no state', { query: {} }, 'LOGIN_TRANSACTION_INVALID'],
    [
      'no transaction cookie',
      { query: { state: 'abc' }, noCookies: true },
      'LOGIN_TRANSACTION_INVALID',
    ],
  ])('fails closed with %s', async (_label, variant, code) => {
    const h = buildFlowHarness();
    const begun = await beginLogin(h);
    const result = await h.flow.callback(
      {
        query: variant.query,
        cookies: 'noCookies' in variant ? new Map() : begun.cookies,
        oldSessionId: undefined,
        userAgentLabel: label,
      },
      caller,
    );
    expect(result).toMatchObject({ ok: false, code });
  });

  it('refuses a state that does not match the stored one', async () => {
    const h = buildFlowHarness();
    const begun = await beginLogin(h);
    // Same cookie name needs the same state hash, so rebind the cookie to a forged state.
    const forged = 'forged-state';
    const cookies = new Map([
      [`__Host-pm_tx_${sha256Hex(forged).slice(0, 16)}`, [...begun.cookies.values()][0] ?? ''],
    ]);
    const result = await h.flow.callback(
      {
        query: { code: 'c', state: forged },
        cookies,
        oldSessionId: undefined,
        userAgentLabel: label,
      },
      caller,
    );
    expect(result).toMatchObject({ ok: false, code: 'STATE_MISMATCH' });
  });

  it('exchanges nothing when the provider reports an error, and never repeats its text', async () => {
    const h = buildFlowHarness();
    const begun = await beginLogin(h);
    const result = await h.flow.callback(
      {
        query: { state: begun.state, error: 'access_denied<script>' },
        cookies: begun.cookies,
        oldSessionId: undefined,
        userAgentLabel: label,
      },
      caller,
    );
    expect(result).toMatchObject({ ok: false, code: 'IDP_ERROR' });
    expect(h.idp.requests.some((r) => r.url.endsWith('/token'))).toBe(false);
  });

  it('reports a failed token exchange', async () => {
    const h = buildFlowHarness();
    h.identities.link('sub-4', [randomUUID()]);
    const begun = await beginLogin(h);
    h.idp.failTokenEndpoint = true;
    const result = await h.flow.callback(
      {
        query: { code: 'x', state: begun.state },
        cookies: begun.cookies,
        oldSessionId: undefined,
        userAgentLabel: label,
      },
      caller,
    );
    expect(result).toMatchObject({ ok: false, code: 'TOKEN_EXCHANGE_FAILED' });
  });

  it('rejects an ID token whose nonce differs from the transaction', async () => {
    const h = buildFlowHarness();
    h.identities.link('sub-5', [randomUUID()]);
    const begun = await beginLogin(h);
    const code = h.idp.issueCode({
      sub: 'sub-5',
      nonce: 'attacker-nonce',
      challenge: begun.challenge,
    });
    const result = await h.flow.callback(
      {
        query: { code, state: begun.state },
        cookies: begun.cookies,
        oldSessionId: undefined,
        userAgentLabel: label,
      },
      caller,
    );
    expect(result).toMatchObject({ ok: false, code: 'ID_TOKEN_INVALID' });
  });

  it('refuses a person who is not linked to any tenant, and creates no session', async () => {
    const h = buildFlowHarness();
    const unknown = await signIn(h, 'sub-new', []);
    expect(unknown.result).toMatchObject({ ok: false, code: 'IDENTITY_NOT_LINKED' });
    expect(
      await h.store.setMembers(
        storeKeys.userSessions('https://idp.example.test/realms/pm', 'sub-new'),
      ),
    ).toEqual([]);
    expect(h.events.map((e) => e.name)).not.toContain('auth.login.success');
  });

  it('identifies the person by issuer and subject, never by email', async () => {
    const h = buildFlowHarness();
    h.identities.link('sub-6', [randomUUID()]);
    const begun = await beginLogin(h);
    const code = h.idp.issueCode({
      sub: 'sub-6',
      nonce: begun.nonce,
      challenge: begun.challenge,
      claims: { email: 'someone@example.test' },
    });
    const result = await h.flow.callback(
      {
        query: { code, state: begun.state },
        cookies: begun.cookies,
        oldSessionId: undefined,
        userAgentLabel: label,
      },
      caller,
    );
    if (!result.ok) throw new Error('the sign-in was refused');
    const resolved = await h.sessions.resolve(result.sessionId);
    if (resolved.kind !== 'active') throw new Error('no session');
    expect(resolved.record.sub).toBe('sub-6');
    expect(resolved.record.identityId).toBe(
      h.identities.identityBySubject.get('https://idp.example.test/realms/pm|sub-6'),
    );
    expect(JSON.stringify(h.events)).not.toMatch(/@/);
  });

  it('replaces the browser old session before storing the new one', async () => {
    const h = buildFlowHarness();
    const tenant = randomUUID();
    const first = await signIn(h, 'sub-7', [tenant]);
    if (!first.result.ok) throw new Error('setup failed');
    const begun = await beginLogin(h);
    const code = h.idp.issueCode({ sub: 'sub-7', nonce: begun.nonce, challenge: begun.challenge });
    const second = await h.flow.callback(
      {
        query: { code, state: begun.state },
        cookies: begun.cookies,
        oldSessionId: first.result.sessionId,
        userAgentLabel: label,
      },
      caller,
    );

    expect(second.ok).toBe(true);
    expect(await h.sessions.resolve(first.result.sessionId)).toEqual({ kind: 'none' });
  });

  it('evicts the oldest session when a sixth device signs in, and audits it', async () => {
    const h = buildFlowHarness();
    const tenant = randomUUID();
    const sessionIds: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      h.clock.nowMs += 1000;
      const { result } = await signIn(h, 'sub-8', [tenant]);
      if (result.ok) sessionIds.push(result.sessionId);
    }
    expect(await h.sessions.resolve(sessionIds[0] ?? '')).toMatchObject({
      kind: 'revoked',
      reason: 'cap_exceeded',
    });
    expect(await h.sessions.resolve(sessionIds[5] ?? '')).toMatchObject({ kind: 'active' });
    expect(h.events.filter((e) => e.name === 'auth.session.revoked')).toHaveLength(1);
  });

  it('reports a store outage as SESSION_STORE_UNAVAILABLE, never as a signed-in session', async () => {
    const h = buildFlowHarness();
    h.identities.link('sub-9', [randomUUID()]);
    const begun = await beginLogin(h);
    h.store.failWith(new Error('down'));
    const result = await h.flow.callback(
      {
        query: { code: 'c', state: begun.state },
        cookies: begun.cookies,
        oldSessionId: undefined,
        userAgentLabel: label,
      },
      caller,
    );
    expect(result).toMatchObject({ ok: false, code: 'SESSION_STORE_UNAVAILABLE' });
  });

  it('audits each failure with its code and no secrets', async () => {
    const h = buildFlowHarness();
    await h.flow.callback(
      { query: { state: 'x' }, cookies: new Map(), oldSessionId: undefined, userAgentLabel: label },
      caller,
    );
    expect(h.events.at(-1)).toMatchObject({
      name: 'auth.login.failure',
      detail: { code: 'LOGIN_TRANSACTION_INVALID' },
    });
  });
});

describe('AuthFlowService.logout', () => {
  async function signedIn() {
    const h = buildFlowHarness();
    const { result } = await signIn(h, 'sub-l', [randomUUID()]);
    if (!result.ok) throw new Error('setup failed');
    return { h, sessionId: result.sessionId };
  }

  it('ends the identity-provider session with the stored refresh token, then destroys the local one', async () => {
    const { h, sessionId } = await signedIn();
    const outcome = await h.flow.logout(sessionId, caller);

    expect(outcome).toBe('ended');
    expect(h.idp.endedRefreshTokens).toHaveLength(1);
    expect(h.idp.endedRefreshTokens[0]).toMatch(/^rt-/);
    expect(await h.sessions.resolve(sessionId)).toEqual({ kind: 'none' });
    expect(h.events.at(-1)).toMatchObject({ name: 'auth.logout', detail: { idp: 'ended' } });
  });

  it('still destroys the local session when the provider is down, and says so', async () => {
    const { h, sessionId } = await signedIn();
    h.idp.failLogoutWith = 'down';

    expect(await h.flow.logout(sessionId, caller)).toBe('failed');
    expect(await h.sessions.resolve(sessionId)).toEqual({ kind: 'none' });
    expect(h.logs.some((l) => l.level === 'error')).toBe(true);
    expect(h.events.at(-1)).toMatchObject({ detail: { idp: 'failed' } });
  });

  it('records already_ended when the provider no longer knows the token', async () => {
    const { h, sessionId } = await signedIn();
    h.idp.failLogoutWith = 'invalid_grant';
    expect(await h.flow.logout(sessionId, caller)).toBe('already_ended');
  });

  it('is idempotent: a second logout, or one with no cookie, succeeds', async () => {
    const { h, sessionId } = await signedIn();
    await h.flow.logout(sessionId, caller);
    expect(await h.flow.logout(sessionId, caller)).toBe('already_ended');
    expect(await h.flow.logout(undefined, caller)).toBe('already_ended');
  });

  it('destroys the local session even when its data key cannot be found', async () => {
    const { h, sessionId } = await signedIn();
    // Wipe the key store the way a lost key row would look.
    const found = await h.sessions.peek(sessionId);
    if (found === null) throw new Error('setup failed');
    await h.store.put(
      storeKeys.session(found.hash),
      JSON.stringify({
        ...found.record,
        refreshTokenEnc: { ...found.record.refreshTokenEnc, kid: randomUUID() },
      }),
      found.record.absoluteExpiresAt,
    );

    expect(await h.flow.logout(sessionId, caller)).toBe('failed');
    expect(await h.sessions.resolve(sessionId)).toEqual({ kind: 'none' });
    expect(h.events.some((e) => e.detail?.['reason'] === 'key_missing')).toBe(true);
  });
});
