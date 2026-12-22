import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { sessionHash } from '../domain/ids.js';
import { buildFlowHarness, type FlowHarness } from '../testing/flow-harness.js';
import { caller, finish, signedIn, startStepUp, tenant } from '../testing/step-up-flow.js';

type Session = Awaited<ReturnType<typeof signedIn>>;

/** Runs `event` once, while the provider is exchanging the code of the next callback. */
function duringExchange(h: FlowHarness, event: () => Promise<unknown>): void {
  const exchange = h.oidc.exchangeCode.bind(h.oidc);
  vi.spyOn(h.oidc, 'exchangeCode').mockImplementationOnce(async (input) => {
    const tokens = await exchange(input);
    await event();
    return tokens;
  });
}

/** Runs `event` once, after the raised session is written and before the old one is taken over. */
function duringAuditAppend(h: FlowHarness, event: () => Promise<unknown>): void {
  const append = h.chain.record.bind(h.chain);
  vi.spyOn(h.chain, 'record').mockImplementationOnce(async (tenantId, audited) => {
    await append(tenantId, audited);
    await event();
  });
}

/** Runs `event` once, after the old session is taken over and before the callback answers. */
function afterTakeOver(h: FlowHarness, event: () => Promise<unknown>): void {
  const amend = h.sessions.amend.bind(h.sessions);
  vi.spyOn(h.sessions, 'amend').mockImplementationOnce(async (hash, change) => {
    await event();
    return amend(hash, change);
  });
}

const live = (h: FlowHarness, session: Session) => h.sessions.listFor(session.record);

const endings: [string, (h: FlowHarness, session: Session) => Promise<unknown>][] = [
  ['the person signs out', (h, s) => h.flow.logout(s.sessionId, caller)],
  ['the person is disabled', (h, s) => h.sessions.revoke(s.hash, s.record, 'user_disabled')],
  ['another device revokes it', (h, s) => h.sessions.revoke(s.hash, s.record, 'device_list')],
  ['the provider logs it out', (h, s) => h.sessions.endHere(s.hash, s.record, 'backchannel')],
  ['the provider refuses a refresh', (h, s) => h.sessions.endRefused(s.hash, s.record)],
  [
    'everything the person has is revoked',
    async (h, s) => {
      for (const entry of await h.sessions.listFor(s.record)) {
        await h.sessions.revoke(entry.hash, entry.record, 'admin');
      }
    },
  ],
];

describe.each([
  ['during the code exchange', duringExchange],
  ['between writing the raised session and taking over the old one', duringAuditAppend],
  ['after taking over the old session', afterTakeOver],
])('a step-up whose session is ended %s', (_when, inject) => {
  it.each(endings)('leaves nothing signed in when %s', async (_why, end) => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    // After the take-over the old record is gone, so an ending still names what it named before.
    inject(h, () => end(h, session));

    const result = await finish(h, start, { sid: 'kc-1' });

    expect(result).toMatchObject({ ok: false, code: 'STEP_UP_NOT_SATISFIED' });
    expect(await live(h, session)).toHaveLength(0);
  });
});

describe('a step-up beside other requests', () => {
  it('keeps the project chosen while the code was exchanged', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    const chosen = randomUUID();
    duringExchange(h, () =>
      h.sessions.amend(session.hash, (record) => ({ ...record, activeProjectId: chosen })),
    );

    const result = await finish(h, start, { sid: 'kc-1' });

    if (!result.ok) throw new Error(result.code);
    const raised = await h.sessions.find(sessionHash(result.sessionId));
    expect(raised?.activeProjectId).toBe(chosen);
  });

  it('refuses the second of two tabs and leaves the first signed in', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const [first, second] = [await startStepUp(h, session), await startStepUp(h, session)];

    const won = await finish(h, first, { sid: 'kc-1' });
    const lost = await finish(h, second, { sid: 'kc-1' });

    if (!won.ok) throw new Error(won.code);
    expect(lost).toMatchObject({ ok: false, code: 'STEP_UP_NOT_SATISFIED' });
    expect((await h.sessions.resolve(won.sessionId)).kind).toBe('active');
    expect(h.idp.endedRefreshTokens).toHaveLength(0);
  });

  it('makes one session out of two that finish together', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const starts = [await startStepUp(h, session), await startStepUp(h, session)];

    const results = await Promise.all(starts.map((start) => finish(h, start, { sid: 'kc-1' })));

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(await live(h, session)).toHaveLength(1);
    expect(h.idp.endedRefreshTokens).toHaveLength(0);
  });

  it('can still be signed out by the provider session once raised', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);

    const result = await finish(h, await startStepUp(h, session), { sid: 'kc-1' });

    if (!result.ok) throw new Error(result.code);
    expect(await h.sessions.hashForProviderSession(session.record.iss, 'kc-1')).toBe(
      sessionHash(result.sessionId),
    );
  });

  it('does not count the session it replaces against the cap', async () => {
    const h = buildFlowHarness({ maxSessionsPerIdentity: 1 });
    const session = await signedIn(h);

    const result = await finish(h, await startStepUp(h, session), { sid: 'kc-1' });

    expect(result).toMatchObject({ ok: true });
    expect(h.events.map((event) => event.name)).not.toContain('auth.session.revoked');
  });

  it('keeps the provider session when the ID token of a step-up is not valid', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    vi.spyOn(h.oidc, 'verifyIdToken').mockRejectedValueOnce(new Error('bad token'));

    const result = await finish(h, start, { sid: 'kc-1' });

    expect(result).toMatchObject({ ok: false });
    expect((await h.sessions.resolve(session.sessionId)).kind).toBe('active');
    expect(h.idp.endedRefreshTokens).toHaveLength(0);
  });
});

describe('the audit row behind a step-up', () => {
  it('is in the chain of the tenant, which the session remembers', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);

    const result = await finish(h, await startStepUp(h, session), { sid: 'kc-1' });

    if (!result.ok) throw new Error(result.code);
    const hash = sessionHash(result.sessionId);
    const raised = await h.sessions.find(hash);
    expect(raised?.authEventTenantId).toBe(tenant);
    expect(h.chained.at(-1)).toMatchObject({
      tenantId: tenant,
      event: { name: 'auth.stepup.success', eventId: raised?.authEventId, sessionHash: hash },
    });
  });

  it('is what a sign-in remembers too', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);

    expect(session.record.authEventTenantId).toBe(tenant);
  });

  it('refuses the step-up when it cannot be written, and keeps the session', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    vi.spyOn(h.chain, 'record').mockRejectedValueOnce(new Error('database down'));

    const result = await finish(h, start, { sid: 'kc-1' });

    expect(result).toMatchObject({ ok: false, code: 'STEP_UP_NOT_SATISFIED' });
    expect((await h.sessions.resolve(session.sessionId)).kind).toBe('active');
    expect(await live(h, session)).toHaveLength(1);
    expect(h.idp.endedRefreshTokens).toHaveLength(0);
  });

  it('is not remembered when a sign-in could not write it', async () => {
    const h = buildFlowHarness();
    vi.spyOn(h.chain, 'record').mockRejectedValueOnce(new Error('database down'));

    const session = await signedIn(h);

    expect(session.record.authEventTenantId).toBeUndefined();
  });
});
