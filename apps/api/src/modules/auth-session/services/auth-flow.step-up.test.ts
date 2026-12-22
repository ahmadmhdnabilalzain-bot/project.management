import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sessionHash } from '../domain/ids.js';
import { buildFlowHarness, type FlowHarness } from '../testing/flow-harness.js';

const caller = { ipHash: 'ip-hash', requestId: 'req-step-up' };
const tenant = randomUUID();

interface Answer {
  readonly sub?: string;
  readonly sid?: string;
  readonly acr?: string;
  /** Seconds before the provider answers that the user last authenticated. */
  readonly authenticatedSecondsAgo?: number;
}

async function finish(
  h: FlowHarness,
  start: Awaited<ReturnType<FlowHarness['flow']['start']>>,
  answer: Answer,
) {
  const url = new URL(start.redirectUrl);
  const code = h.idp.issueCode({
    sub: answer.sub ?? 'sub-1',
    nonce: url.searchParams.get('nonce') ?? '',
    challenge: url.searchParams.get('code_challenge') ?? '',
    acr: answer.acr ?? 'pm-password',
    authTime: Math.floor(h.clock.nowMs / 1000) - (answer.authenticatedSecondsAgo ?? 0),
    ...(answer.sid === undefined ? {} : { sid: answer.sid }),
  });
  return h.flow.callback(
    {
      query: { code, state: url.searchParams.get('state') ?? '' },
      cookies: new Map([[start.txCookie.name, start.txCookie.value]]),
      oldSessionId: undefined,
      userAgentLabel: 'Chrome on Windows',
    },
    caller,
  );
}

async function signedIn(h: FlowHarness) {
  h.identities.link('sub-1', [tenant]);
  h.identities.link('sub-2', [tenant]);
  const start = await h.flow.start({ returnTo: undefined, transactionCookieCount: 0 }, caller);
  const result = await finish(h, start, { sid: 'kc-1', acr: 'pm-password' });
  if (!result.ok) throw new Error(result.code);
  const found = await h.sessions.peek(result.sessionId);
  if (found === null) throw new Error('no session');
  // Long enough ago that a signature would ask again.
  h.clock.nowMs += 600_000;
  return { sessionId: result.sessionId, ...found };
}

const startStepUp = (
  h: FlowHarness,
  session: Awaited<ReturnType<typeof signedIn>>,
  acr: 'pm-password' | 'pm-mfa' = 'pm-password',
) =>
  h.flow.start(
    {
      returnTo: '/sign/1',
      transactionCookieCount: 0,
      currentSessionId: session.sessionId,
      stepUp: { acr, session },
    },
    caller,
  );

const kind = async (h: FlowHarness, id: string) => (await h.sessions.resolve(id)).kind;
const names = (h: FlowHarness) => h.events.map((event) => event.name);

describe('starting a step-up', () => {
  it('asks the provider to authenticate again, at the level wanted', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);

    const start = await startStepUp(h, session);

    const url = new URL(start.redirectUrl);
    expect(url.searchParams.get('max_age')).toBe('0');
    expect(url.searchParams.get('acr_values')).toBe('pm-password');
    expect(names(h)).toContain('auth.stepup.requested');
  });

  it('is not what an ordinary sign-in asks', async () => {
    const h = buildFlowHarness();

    const start = await h.flow.start({ returnTo: undefined, transactionCookieCount: 0 }, caller);

    const url = new URL(start.redirectUrl);
    expect(url.searchParams.has('max_age')).toBe(false);
    expect(url.searchParams.has('acr_values')).toBe(false);
  });
});

describe('a step-up the provider satisfies', () => {
  it('replaces the session, keeping its start and its end', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);

    const result = await finish(h, await startStepUp(h, session), { sid: 'kc-1' });

    expect(result).toMatchObject({ ok: true, redirectTo: '/sign/1' });
    if (!result.ok) throw new Error(result.code);
    expect(result.sessionId).not.toBe(session.sessionId);
    expect(await kind(h, session.sessionId)).toBe('none');
    const next = await h.sessions.find(sessionHash(result.sessionId));
    expect(next).toMatchObject({
      createdAt: session.record.createdAt,
      absoluteExpiresAt: session.record.absoluteExpiresAt,
      activeTenantId: tenant,
      authTime: Math.floor(h.clock.nowMs / 1000) * 1000,
      acr: 'pm-password',
    });
    expect(h.idp.endedRefreshTokens).toHaveLength(0);
    expect(names(h)).toContain('auth.stepup.success');
    expect(names(h).filter((name) => name === 'auth.login.success')).toHaveLength(1);
  });

  // A caller can set the request id, so it cannot name the event that evidence points to.
  it('names its audit event with an id of the server, kept in the session', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);

    const result = await finish(h, await startStepUp(h, session), { sid: 'kc-1' });

    if (!result.ok) throw new Error(result.code);
    const next = await h.sessions.find(sessionHash(result.sessionId));
    const event = h.events.find((e) => e.name === 'auth.stepup.success');
    expect(next?.authEventId).toMatch(/^[0-9a-f-]{36}$/);
    expect(event?.detail).toMatchObject({ eventId: next?.authEventId });
    expect(next?.authEventId).not.toBe(session.record.authEventId);
  });

  it('records the company account the session keeps, not one worked out again', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const other = randomUUID();
    h.identities.link('sub-1', [tenant, other]);

    await finish(h, await startStepUp(h, session), { sid: 'kc-1' });

    expect(h.events.find((e) => e.name === 'auth.stepup.success')).toMatchObject({
      tenantId: tenant,
    });
  });

  it('is refused once the company account of the session is no longer the person’s', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    h.identities.link('sub-1', [randomUUID()]);

    const result = await finish(h, await startStepUp(h, session), { sid: 'kc-1' });

    expect(result).toMatchObject({ ok: false, code: 'STEP_UP_NOT_SATISFIED' });
    expect(await kind(h, session.sessionId)).toBe('active');
    expect(h.idp.endedRefreshTokens).toHaveLength(0);
  });
});

describe('a step-up that is refused', () => {
  it.each<[string, Answer]>([
    ['another person signed in', { sub: 'sub-2', sid: 'kc-2' }],
    ['the level is lower than asked', { sid: 'kc-1', acr: '1' }],
    ['the authentication is older than the request', { sid: 'kc-1', authenticatedSecondsAgo: 120 }],
  ])('leaves the session as it was when %s', async (_label, answer) => {
    const h = buildFlowHarness();
    const session = await signedIn(h);

    const result = await finish(h, await startStepUp(h, session), answer);

    expect(result).toMatchObject({ ok: false, code: 'STEP_UP_NOT_SATISFIED' });
    expect(await kind(h, session.sessionId)).toBe('active');
    expect(names(h)).toContain('auth.stepup.failure');
  });

  it('keeps the provider session the signed-in user is still on', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);

    await finish(h, await startStepUp(h, session), { sid: 'kc-1', acr: '1' });

    expect(h.idp.endedRefreshTokens).toHaveLength(0);
  });

  it('ends a provider session that no session of ours is on', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);

    await finish(h, await startStepUp(h, session), { sub: 'sub-2', sid: 'kc-2' });

    expect(h.idp.endedRefreshTokens).toHaveLength(1);
  });

  it('does not bring back a session that was ended meanwhile', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    await h.flow.logout(session.sessionId, caller);
    h.idp.endedRefreshTokens.length = 0;

    const result = await finish(h, start, { sid: 'kc-new' });

    expect(result).toMatchObject({ ok: false, code: 'STEP_UP_NOT_SATISFIED' });
    expect(h.idp.endedRefreshTokens).toHaveLength(1);
  });
});
