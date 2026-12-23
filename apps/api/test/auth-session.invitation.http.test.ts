import { afterEach, describe, expect, it } from 'vitest';
import { InvitationRefusedError } from '../src/modules/tenancy/domain/tenancy.errors.js';
import { SESSION_COOKIE } from '../src/modules/auth-session/domain/cookies.js';
import {
  Browser,
  ORIGIN,
  type StartedAuthApp,
  closeAuthApps,
  startAuthApp,
} from './support/auth-session-harness.js';
import { holdClockDuringEachTest } from './support/hold-clock.js';

afterEach(closeAuthApps);

const TENANT = '11111111-1111-4111-8111-111111111111';
const TOKEN = `${TENANT}.a-secret-part-of-the-token`;
const SUBJECT = 'invited-person';
const PREVIEW = '/api/auth/invitations/preview';
const START = '/api/auth/invitations/start';
const HEADERS = { 'x-pm-csrf': '1', origin: ORIGIN };
const PREVIEW_PER_CLIENT_LIMIT = 10;

const post = (browser: Browser, url: string, headers: Record<string, string> = HEADERS) =>
  browser.request('POST', url, headers, undefined, { token: TOKEN });

/** The whole path: start, sign in at the provider, come back to the callback. */
async function acceptAs(s: StartedAuthApp, browser: Browser, claims: Record<string, unknown>) {
  const started = await post(browser, START);
  const target = new URL(started.json<{ authorizationUrl: string }>().authorizationUrl);
  const code = s.idp.issueCode({
    sub: SUBJECT,
    nonce: target.searchParams.get('nonce') ?? '',
    challenge: target.searchParams.get('code_challenge') ?? '',
    claims,
  });
  const state = target.searchParams.get('state') ?? '';
  return browser.request('GET', `/api/auth/callback?code=${code}&state=${state}`);
}

describe('the invitation routes', () => {
  it('names who invites, without a session', async () => {
    const s = await startAuthApp();

    const response = await post(new Browser(s), PREVIEW);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ tenantName: 'Tenant', organisationName: 'Organisation' });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it.each([PREVIEW, START])('refuses %s without the anti-forgery header', async (url) => {
    const s = await startAuthApp();

    const response = await post(new Browser(s), url, { origin: ORIGIN });

    expect(response.statusCode).toBe(403);
  });

  it('refuses a body with anything but the token', async () => {
    const s = await startAuthApp();

    const response = await new Browser(s).request('POST', PREVIEW, HEADERS, undefined, {
      token: TOKEN,
      tenantId: TENANT,
    });

    expect(response.statusCode).toBe(400);
  });

  it('starts no sign-in for a dead token', async () => {
    const s = await startAuthApp();
    s.invitations.previewFailure = new InvitationRefusedError('expired');
    const browser = new Browser(s);

    const response = await post(browser, START);

    expect(response.statusCode).toBe(422);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.json()).not.toHaveProperty('authorizationUrl');
  });

  it('signs an invited person in to the tenant that invited them', async () => {
    const s = await startAuthApp();
    const browser = new Browser(s);

    const back = await acceptAs(s, browser, { email: 'a@example.test', email_verified: true });

    expect(back.statusCode).toBe(302);
    expect(back.headers.location).toBe('/');
    expect(browser.jar.get(SESSION_COOKIE)).toBeDefined();
    expect(s.invitations.accepted).toHaveLength(1);
  });

  it('sends a refused invitation to the failure page with one code', async () => {
    const s = await startAuthApp();
    s.invitations.refusal = 'address_mismatch';
    const browser = new Browser(s);

    const back = await acceptAs(s, browser, { email: 'b@example.test', email_verified: true });

    expect(back.headers.location).toBe('/login-failed?code=INVITATION_INVALID');
    expect(browser.jar.get(SESSION_COOKIE)).toBeUndefined();
  });

  describe('within one minute', () => {
    holdClockDuringEachTest();

    it('limits how often one client may ask', async () => {
      const s = await startAuthApp();
      const browser = new Browser(s);
      browser.jar.set(SESSION_COOKIE, 'one-client');

      const statuses = await Promise.all(
        Array.from({ length: PREVIEW_PER_CLIENT_LIMIT + 1 }, () => post(browser, PREVIEW)),
      );

      expect(statuses.filter((r) => r.statusCode === 429)).toHaveLength(1);
    });
  });
});
