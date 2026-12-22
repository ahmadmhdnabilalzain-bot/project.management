import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { storeKeys } from '../domain/keys.js';
import { sessionHash } from '../domain/ids.js';
import { buildFlowHarness, type FlowHarness, signIn } from '../testing/flow-harness.js';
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
    expect(h.chained.at(-2)).toMatchObject({
      tenantId: tenant,
      event: {
        name: 'auth.stepup.reauthenticated',
        eventId: raised?.authEventId,
        sessionHash: hash,
      },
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

describe('the small print of a step-up', () => {
  it('counts neither of two successors being written against the cap', async () => {
    const h = buildFlowHarness({ maxSessionsPerIdentity: 2 });
    const session = await signedIn(h);
    const other = await signIn(h, 'sub-1', [tenant]);
    const starts = [await startStepUp(h, session), await startStepUp(h, session)];
    const revoke = vi.spyOn(h.sessions, 'revoke');

    await Promise.all(starts.map((start) => finish(h, start, { sid: 'kc-1' })));

    expect((await h.sessions.resolve(other.sessionId)).kind).toBe('active');
    expect(revoke).not.toHaveBeenCalled();
  });

  it('audits an eviction even when the session is then not raised', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    vi.spyOn(h.sessions, 'createSuccessor').mockResolvedValueOnce(['0123456789abcdef']);
    vi.spyOn(h.sessions, 'takeOver').mockResolvedValueOnce(null);

    await finish(h, start, { sid: 'kc-1' });

    expect(h.events).toContainEqual(
      expect.objectContaining({ name: 'auth.session.revoked', sidHash: '01234567' }),
    );
  });

  it('records that the person signed in again, then that the session was raised', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);

    const result = await finish(h, await startStepUp(h, session), { sid: 'kc-1' });

    if (!result.ok) throw new Error(result.code);
    const raised = await h.sessions.find(sessionHash(result.sessionId));
    expect(h.chained.slice(-2).map((entry) => entry.event.name)).toEqual([
      'auth.stepup.reauthenticated',
      'auth.stepup.success',
    ]);
    expect(h.chained.at(-2)?.event.eventId).toBe(raised?.authEventId);
    expect(h.chained.at(-1)?.event.eventId).toBeUndefined();
  });

  it('records no success for a session that could not be raised', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    duringAuditAppend(h, () => h.flow.logout(session.sessionId, caller));

    await finish(h, start, { sid: 'kc-1' });

    expect(h.chained.map((entry) => entry.event.name)).not.toContain('auth.stepup.success');
  });

  it('marks the old session handed on, so a late refresh cannot end the provider session', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);

    await finish(h, await startStepUp(h, session), { sid: 'kc-1' });

    expect(await h.sessions.providerSessionWasHandedOn(session.hash)).toBe(true);
  });

  it('ends the provider session of a refused sign-in even when the store cannot be asked', async () => {
    const h = buildFlowHarness();
    vi.spyOn(h.sessions, 'providerSessionInUse').mockRejectedValue(new Error('store down'));
    const start = await h.flow.start({ returnTo: undefined, transactionCookieCount: 0 }, caller);

    const result = await finish(h, start, { sub: 'nobody', sid: 'kc-9' });

    expect(result).toMatchObject({ ok: false, code: 'IDENTITY_NOT_LINKED' });
    expect(h.idp.endedRefreshTokens).toHaveLength(1);
  });

  it('leaves the provider session of a refused step-up when the store cannot be asked', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    vi.spyOn(h.sessions, 'providerSessionInUse').mockRejectedValue(new Error('store down'));

    await finish(h, start, { sid: 'kc-1', acr: '1' });

    expect(h.idp.endedRefreshTokens).toHaveLength(0);
  });

  it('comes back to the page it started from when it fails', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);

    const result = await finish(h, await startStepUp(h, session), { sid: 'kc-1', acr: '1' });

    expect(result).toMatchObject({ ok: false, stepUpReturnTo: '/sign/1' });
  });
});

describe('a step-up that breaks half way', () => {
  it('still hands over the new session when a step after the take-over throws', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    vi.spyOn(h.sessions, 'indexProviderSession').mockRejectedValue(new Error('store down'));

    const result = await finish(h, start, { sid: 'kc-1' });

    if (!result.ok) throw new Error(result.code);
    expect((await h.sessions.resolve(result.sessionId)).kind).toBe('active');
    expect(h.chained.at(-1)?.event.name).toBe('auth.stepup.success');
  });

  it('still hands over when the take-over throws after the old session is gone', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    vi.spyOn(h.store, 'setRemove').mockRejectedValueOnce(new Error('store down'));

    const result = await finish(h, start, { sid: 'kc-1' });

    if (!result.ok) throw new Error(result.code);
    expect((await h.sessions.resolve(result.sessionId)).kind).toBe('active');
  });

  it('keeps the old session and records the failure when the take-over could not happen', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    vi.spyOn(h.sessions, 'takeOver').mockRejectedValueOnce(new Error('store down'));

    const result = await finish(h, start, { sid: 'kc-1' });

    expect(result).toMatchObject({ ok: false, stepUpReturnTo: '/sign/1' });
    expect((await h.sessions.resolve(session.sessionId)).kind).toBe('active');
    expect(h.chained.at(-1)?.event.name).toBe('auth.stepup.failure');
  });

  it('audits an eviction when the raise then throws', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    vi.spyOn(h.sessions, 'createSuccessor').mockResolvedValueOnce(['0123456789abcdef']);
    vi.spyOn(h.sessions, 'takeOver').mockRejectedValueOnce(new Error('store down'));

    await finish(h, start, { sid: 'kc-1' });

    expect(h.events).toContainEqual(
      expect.objectContaining({ name: 'auth.session.revoked', sidHash: '01234567' }),
    );
  });

  it('logs that the store could not say whether a provider session is in use', async () => {
    const h = buildFlowHarness();
    vi.spyOn(h.sessions, 'providerSessionInUse').mockRejectedValue(new Error('store down'));
    const start = await h.flow.start({ returnTo: undefined, transactionCookieCount: 0 }, caller);

    await finish(h, start, { sub: 'nobody', sid: 'kc-9' });

    expect(h.logs.map((entry) => entry.message)).toContainEqual(expect.stringContaining('in use'));
  });

  it('evicts neither session when two are stepped up at once at the cap', async () => {
    const h = buildFlowHarness({ maxSessionsPerIdentity: 2 });
    const first = await signedIn(h);
    const second = await signedIn(h);
    const starts = [await startStepUp(h, first), await startStepUp(h, second)];
    const revoke = vi.spyOn(h.sessions, 'revoke');

    const results = await Promise.all(starts.map((start) => finish(h, start, { sid: 'kc-1' })));

    expect(results.map((result) => result.ok)).toEqual([true, true]);
    expect(revoke).not.toHaveBeenCalled();
  });
});

describe('a take-over that cannot tell what happened', () => {
  it('fails the step-up when the old session went and it was not this request that took it', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    const getAndDelete = h.store.getAndDelete.bind(h.store);
    vi.spyOn(h.store, 'getAndDelete').mockImplementation(async (key) => {
      if (key !== storeKeys.session(session.hash)) return getAndDelete(key);
      // Another request removes the session, and this one is told nothing.
      await h.store.delete([key]);
      throw new Error('store down');
    });

    const result = await finish(h, start, { sid: 'kc-1' });

    expect(result).toMatchObject({ ok: false });
    expect(await h.sessions.successorsOf(session.hash)).toEqual([]);
  });
});

/** The person's session starts acting for another company, as a switch in another tab would. */
const switchCompany = (h: FlowHarness, session: Session) =>
  h.sessions.amend(session.hash, (current) => ({ ...current, activeTenantId: randomUUID() }));

describe('a company account that changes under a step-up', () => {
  it('fails it and keeps the old session when the change came before the take-over', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    duringAuditAppend(h, () => switchCompany(h, session));

    const result = await finish(h, start, { sid: 'kc-1' });

    expect(result).toMatchObject({ ok: false });
    expect((await live(h, session)).map((entry) => entry.hash)).toEqual([session.hash]);
  });

  it('fails it when the change came in the middle of the take-over', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    const takeOver = h.sessions.takeOver.bind(h.sessions);
    vi.spyOn(h.sessions, 'takeOver').mockImplementationOnce(async (replaces, same) => {
      await switchCompany(h, session);
      return takeOver(replaces, same);
    });

    const result = await finish(h, start, { sid: 'kc-1' });

    expect(result).toMatchObject({ ok: false });
    expect(await live(h, session)).toHaveLength(0);
  });
});

describe('a store that fails around the raise', () => {
  it('still hands out the raised session when the clean-up after it fails', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    vi.spyOn(h.sessions, 'providerSessionStillUsed').mockRejectedValueOnce(new Error('store down'));

    const result = await finish(h, start, { sid: 'kc-2' });

    expect(result).toMatchObject({ ok: true });
    expect(h.logs.map((entry) => entry.message)).toContain('Clean-up after a step-up failed');
  });

  it('removes the successor it wrote when the store fails right after', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    const create = h.sessions.createSuccessor.bind(h.sessions);
    vi.spyOn(h.sessions, 'createSuccessor').mockImplementationOnce(async (...args) => {
      await create(...args);
      throw new Error('store down');
    });

    const result = await finish(h, start, { sid: 'kc-1' });

    expect(result).toMatchObject({ ok: false });
    expect((await live(h, session)).map((entry) => entry.hash)).toEqual([session.hash]);
  });

  it('says so in the log when that successor cannot be removed either', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    vi.spyOn(h.sessions, 'createSuccessor').mockRejectedValueOnce(new Error('store down'));
    vi.spyOn(h.sessions, 'destroy').mockRejectedValueOnce(new Error('store still down'));

    const result = await finish(h, start, { sid: 'kc-1' });

    expect(result).toMatchObject({ ok: false });
    expect(h.logs.map((entry) => entry.message)).toContain(
      'An unused successor session could not be removed',
    );
  });
});

describe('a read that fails after the successor is written', () => {
  it('removes the successor, which nobody will hold', async () => {
    const h = buildFlowHarness();
    const session = await signedIn(h);
    const start = await startStepUp(h, session);
    // From the moment the audit row is in, the old session can no longer be read.
    duringAuditAppend(h, () => {
      vi.spyOn(h.sessions, 'find').mockRejectedValueOnce(new Error('store down'));
      return Promise.resolve();
    });

    const result = await finish(h, start, { sid: 'kc-1' });

    expect(result).toMatchObject({ ok: false });
    expect((await live(h, session)).map((entry) => entry.hash)).toEqual([session.hash]);
  });
});
