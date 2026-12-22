import { randomUUID } from 'node:crypto';
import type { FlowHarness } from './flow-harness.js';

/** A signed-in person and their way through a step-up, for the tests of the callback. */
export const caller = { ipHash: 'ip-hash', requestId: 'req-step-up' };
export const tenant = randomUUID();

export interface Answer {
  readonly sub?: string;
  readonly sid?: string;
  readonly acr?: string;
  /** Seconds before the provider answers that the user last authenticated. */
  readonly authenticatedSecondsAgo?: number;
}

export async function finish(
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

export async function signedIn(h: FlowHarness) {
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

export const startStepUp = (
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
