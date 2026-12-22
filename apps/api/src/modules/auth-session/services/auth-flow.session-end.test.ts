import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { buildFlowHarness, type FlowHarness } from '../testing/flow-harness.js';

const caller = { ipHash: 'ip-hash', requestId: 'req-1' };
const tenant = randomUUID();

/** Signs in; the callback never carries the old cookie, as after a cross-site redirect. */
async function signIn(h: FlowHarness, options: { current?: string; sid?: string } = {}) {
  if (!h.identities.identityBySubject.has('https://idp.example.test/realms/pm|sub-1')) {
    h.identities.link('sub-1', [tenant]);
  }
  const start = await h.flow.start(
    { returnTo: undefined, transactionCookieCount: 0, currentSessionId: options.current },
    caller,
  );
  const url = new URL(start.redirectUrl);
  const code = h.idp.issueCode({
    sub: 'sub-1',
    nonce: url.searchParams.get('nonce') ?? '',
    challenge: url.searchParams.get('code_challenge') ?? '',
    ...(options.sid === undefined ? {} : { sid: options.sid }),
  });
  const result = await h.flow.callback(
    {
      query: { code, state: url.searchParams.get('state') ?? '' },
      cookies: new Map([[start.txCookie.name, start.txCookie.value]]),
      oldSessionId: undefined,
      userAgentLabel: 'Chrome on Windows',
    },
    caller,
  );
  if (!result.ok) throw new Error(`sign-in failed: ${result.code}`);
  h.clock.nowMs += 1000;
  return result.sessionId;
}

const kind = async (h: FlowHarness, id: string) => (await h.sessions.resolve(id)).kind;

describe('the session a sign-in replaces', () => {
  it('ends, here and at the provider, although the callback did not carry its cookie', async () => {
    const h = buildFlowHarness();
    const old = await signIn(h);

    const next = await signIn(h, { current: old });

    expect(await kind(h, old)).toBe('none');
    expect(await kind(h, next)).toBe('active');
    expect(h.idp.endedRefreshTokens).toHaveLength(1);
  });

  it('keeps the provider session that the new sign-in reuses', async () => {
    const h = buildFlowHarness();
    const old = await signIn(h, { sid: 'kc-same' });

    const next = await signIn(h, { current: old, sid: 'kc-same' });

    expect(await kind(h, old)).toBe('none');
    expect(await kind(h, next)).toBe('active');
    expect(h.idp.endedRefreshTokens).toHaveLength(0);
  });
});

describe('a sign-in that takes over the provider session', () => {
  it('ends that session when it then fails, so nothing stays signed in without one of ours', async () => {
    const h = buildFlowHarness();
    const old = await signIn(h, { sid: 'kc-same' });
    vi.spyOn(h.sessions, 'create').mockRejectedValueOnce(new Error('no room'));

    await expect(signIn(h, { current: old, sid: 'kc-same' })).rejects.toThrow('LOGIN_FAILED');

    expect(await kind(h, old)).toBe('none');
    expect(h.idp.endedRefreshTokens).toHaveLength(1);
  });

  it('keeps the old session when it cannot first record the hand-over', async () => {
    const h = buildFlowHarness();
    const old = await signIn(h, { sid: 'kc-same' });
    const put = h.store.put.bind(h.store);
    vi.spyOn(h.store, 'put').mockImplementation((key, ...rest) =>
      key.startsWith('pm:handon:')
        ? Promise.reject(new Error('store write refused'))
        : put(key, ...rest),
    );

    await expect(signIn(h, { current: old, sid: 'kc-same' })).rejects.toThrow('LOGIN_FAILED');

    expect(await kind(h, old)).toBe('active');
  });
});

describe('a provider session that two of our sessions share', () => {
  it('is left alone when a new sign-in replaces one of them', async () => {
    const h = buildFlowHarness();
    const other = await signIn(h, { sid: 'kc-shared' });
    const current = await signIn(h, { sid: 'kc-shared' });

    await signIn(h, { current, sid: 'kc-new' });

    expect(await kind(h, current)).toBe('none');
    expect(await kind(h, other)).toBe('active');
    expect(h.idp.endedRefreshTokens).toHaveLength(0);
  });
});

describe('a session ended by someone else than its own browser', () => {
  async function two() {
    const h = buildFlowHarness();
    const other = await signIn(h);
    const current = await signIn(h);
    const resolved = await h.sessions.resolve(current);
    if (resolved.kind !== 'active') throw new Error('setup failed');
    return { h, other, current: resolved };
  }

  it('also ends at the provider when revoked from the device list', async () => {
    const { h, other, current } = await two();

    await h.sessions.revokeOthers(current, 'device_list');

    expect(await kind(h, other)).toBe('revoked');
    expect(h.idp.endedRefreshTokens).toHaveLength(1);
  });

  it('also ends at the provider when evicted at the cap', async () => {
    const h = buildFlowHarness({ maxSessionsPerIdentity: 1 });
    const oldest = await signIn(h);

    await signIn(h);

    expect(await kind(h, oldest)).toBe('revoked');
    expect(h.idp.endedRefreshTokens).toHaveLength(1);
  });

  it('keeps a provider session that a remaining session still uses', async () => {
    const h = buildFlowHarness({ maxSessionsPerIdentity: 1 });
    await signIn(h, { sid: 'kc-shared' });

    await signIn(h, { sid: 'kc-shared' });

    expect(h.idp.endedRefreshTokens).toHaveLength(0);
  });

  it('ends at once here when the provider is down, and logs what was left behind', async () => {
    const { h, other, current } = await two();
    h.idp.failLogoutWith = 'down';

    await h.sessions.revokeOthers(current, 'device_list');

    expect(await kind(h, other)).toBe('revoked');
    expect(h.logs.filter((line) => line.level === 'error').map((line) => line.message)).toEqual([
      'Identity provider logout failed; local session destroyed',
    ]);
  });
});
