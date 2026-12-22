import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { SessionStoreUnavailableError } from '../src/modules/auth-session/ports/session-store.port.js';
import { AUTH_LIMITS } from '../src/modules/auth-session/services/rate-limiter.js';
import {
  Browser,
  closeAuthApps,
  postLogoutToken as notify,
  startAuthApp,
} from './support/auth-session-harness.js';
import { holdClockDuringEachTest } from './support/hold-clock.js';

afterEach(closeAuthApps);

const SUBJECT = 'sub-backchannel';

async function twoBrowsers() {
  const s = await startAuthApp();
  s.identities.link(SUBJECT, [randomUUID()]);
  const first = new Browser(s);
  await first.signIn(SUBJECT);
  const second = new Browser(s);
  await second.signIn(SUBJECT);
  const sids = [...s.idp.issuedSids];
  return { s, first, second, sids };
}

const state = async (browser: Browser) => {
  const response = await browser.request('GET', '/api/auth/session');
  return response.json<{ authenticated?: boolean; code?: string }>();
};

describe('back-channel logout (ADR-0011 D6)', () => {
  holdClockDuringEachTest();

  it('ends the one session named by sid, and tells that browser why', async () => {
    const { s, first, second, sids } = await twoBrowsers();

    const response = await notify(s, s.idp.logoutToken({ sid: sids[0], sub: SUBJECT }));

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(await state(first)).toMatchObject({ code: 'SESSION_REVOKED' });
    expect(await state(second)).toMatchObject({ authenticated: true });
    // The provider ended it: it is not asked to end it again.
    expect(s.idp.endedRefreshTokens).toEqual([]);
  });

  it('works with a sid and no subject', async () => {
    const { s, first, second, sids } = await twoBrowsers();

    expect((await notify(s, s.idp.logoutToken({ sid: sids[1] }))).statusCode).toBe(200);

    expect(await state(first)).toMatchObject({ authenticated: true });
    expect(await state(second)).toMatchObject({ code: 'SESSION_REVOKED' });
  });

  it('ends every session of the person when only the subject is named', async () => {
    const { s, first, second } = await twoBrowsers();

    expect((await notify(s, s.idp.logoutToken({ sub: SUBJECT }))).statusCode).toBe(200);

    expect(await state(first)).toMatchObject({ code: 'SESSION_REVOKED' });
    expect(await state(second)).toMatchObject({ code: 'SESSION_REVOKED' });
  });

  it('answers 200 for a session it does not hold', async () => {
    const { s, first } = await twoBrowsers();

    expect((await notify(s, s.idp.logoutToken({ sid: 'kc-unknown' }))).statusCode).toBe(200);

    expect(await state(first)).toMatchObject({ authenticated: true });
  });

  it('takes the same token again when acting on it failed', async () => {
    const { s, first, sids } = await twoBrowsers();
    const token = s.idp.logoutToken({ sid: sids[0] });
    vi.spyOn(s.store, 'put').mockRejectedValueOnce(new SessionStoreUnavailableError());

    expect((await notify(s, token)).statusCode).toBe(503);
    await first.signIn(SUBJECT);
    expect((await notify(s, token)).statusCode).toBe(200);
  });

  it('answers 503, not 400, when the provider keys cannot be fetched', async () => {
    const s = await startAuthApp();
    s.idp.failCertsEndpoint = true;
    const certCalls = () => s.idp.requests.filter((r) => r.url.endsWith('/certs')).length;

    const answers = await Promise.all(
      [1, 2, 3].map(() => notify(s, s.idp.logoutToken({ sid: 'kc-any' }))),
    );
    const later = await notify(s, s.idp.logoutToken({ sid: 'kc-any' }));

    expect([...answers, later].map((r) => r.statusCode)).toEqual([503, 503, 503, 503]);
    // One fetch for all of them: a failure is not repeated for every caller.
    expect(certCalls()).toBe(1);
  });

  it('refuses a token a second time', async () => {
    const { s, sids } = await twoBrowsers();
    const token = s.idp.logoutToken({ sid: sids[0] });

    expect((await notify(s, token)).statusCode).toBe(200);
    expect((await notify(s, token)).statusCode).toBe(400);
  });

  const nowS = () => Math.floor(Date.now() / 1000);
  it.each([
    ['another issuer', () => ({ iss: 'https://other.example.test/realms/pm' }), {}],
    ['another audience', () => ({ aud: 'another-client' }), {}],
    ['an ID token type', () => ({}), { typ: 'JWT' }],
    ['no type', () => ({}), { typ: undefined }],
    ['no events claim', () => ({ events: undefined }), {}],
    ['another event', () => ({ events: { 'https://example.test/other': {} } }), {}],
    ['a nonce', () => ({ nonce: 'n' }), {}],
    ['an old iat', () => ({ iat: nowS() - 151 }), {}],
    ['no exp', () => ({ exp: undefined }), {}],
    ['a past exp', () => ({ exp: nowS() - 31 }), {}],
    ['a future iat', () => ({ iat: nowS() + 31 }), {}],
    ['no iat', () => ({ iat: undefined }), {}],
    ['no jti', () => ({ jti: undefined }), {}],
    ['neither sid nor sub', () => ({ sid: undefined, sub: undefined }), {}],
    ['an unsigned algorithm', () => ({}), { alg: 'none' }],
    ['an unknown key', () => ({}), { kid: 'unknown' }],
  ] as const)('refuses %s and ends nothing', async (_name, claims, header) => {
    const { s, first, sids } = await twoBrowsers();

    const response = await notify(
      s,
      s.idp.logoutToken({ sid: sids[0], sub: SUBJECT, ...claims() }, header),
    );

    expect(response.statusCode).toBe(400);
    expect(response.json<{ code: string }>().code).toBe('BAD_REQUEST');
    expect(await state(first)).toMatchObject({ authenticated: true });
  });

  it('refuses a changed signature and a body without a token', async () => {
    const { s, sids } = await twoBrowsers();
    const [head = '', body = ''] = s.idp.logoutToken({ sid: sids[0] }).split('.');

    expect((await notify(s, `${head}.${body}.AAAA`)).statusCode).toBe(400);
    expect((await notify(s, '')).statusCode).toBe(400);
  });

  // Signing out a company or the realm sends one call per session, all from the provider's address.
  it('ends every session when the provider sends 200 logouts in one minute', async () => {
    const s = await startAuthApp();
    const browsers: Browser[] = [];
    for (let i = 0; i < 200; i += 1) {
      const subject = `sub-many-${String(i)}`;
      s.identities.link(subject, [randomUUID()]);
      const browser = new Browser(s);
      await browser.signIn(subject);
      browsers.push(browser);
    }

    const answers = new Set<number>();
    for (const sid of s.idp.issuedSids) {
      answers.add((await notify(s, s.idp.logoutToken({ sid }))).statusCode);
    }

    expect(s.idp.issuedSids).toHaveLength(200);
    expect([...answers]).toEqual([200]);
    for (const browser of browsers) {
      expect(await state(browser)).toMatchObject({ code: 'SESSION_REVOKED' });
    }
  }, 60_000);

  it('limits one address', async () => {
    const s = await startAuthApp();
    let last = 0;
    for (let i = 0; i <= AUTH_LIMITS.backchannel.perIp; i += 1) {
      last = (await notify(s, 'x.y.z')).statusCode;
    }
    expect(last).toBe(429);
  });
});
