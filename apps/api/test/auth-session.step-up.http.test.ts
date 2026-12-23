import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { StepUpService } from '../src/modules/auth-session/services/step-up.service.js';
import { SESSION_COOKIE } from '../src/modules/auth-session/domain/cookies.js';
import { STEP_UP_CHECK } from '../src/platform/authz/step-up.js';
import {
  Browser,
  closeAuthApps,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { holdClockDuringEachTest } from './support/hold-clock.js';

afterEach(async () => {
  await closeAuthApps();
});

const DELETE_OTHERS = '/api/auth/sessions';
const anHourAgo = () => Math.floor(Date.now() / 1000) - 3_600;

async function signedInLongAgo(s: StartedAuthApp) {
  s.identities.link('sub-signer', [randomUUID()]);
  const browser = new Browser(s);
  await browser.signIn('sub-signer', '/', anHourAgo());
  return browser;
}

/** Follows the step-up redirect through the fake provider, as the browser would. */
async function stepUp(s: StartedAuthApp, browser: Browser) {
  const start = await browser.request('GET', '/api/auth/step-up?acr=pm-password&return_to=/sign');
  expect(start.statusCode, start.body).toBe(302);
  const target = new URL(String(start.headers.location));
  const code = s.idp.issueCode({
    sub: 'sub-signer',
    nonce: target.searchParams.get('nonce') ?? '',
    challenge: target.searchParams.get('code_challenge') ?? '',
    acr: 'pm-password',
  });
  return browser.request(
    'GET',
    `/api/auth/callback?code=${code}&state=${target.searchParams.get('state') ?? ''}`,
  );
}

describe('step-up over HTTP', () => {
  it('says what is wanted, raises the session and lets the action through', async () => {
    const s = await startAuthApp();
    const browser = await signedInLongAgo(s);
    const before = browser.jar.get(SESSION_COOKIE);

    const refused = await browser.csrf('DELETE', DELETE_OTHERS);
    const back = await stepUp(s, browser);
    const retried = await browser.csrf('DELETE', DELETE_OTHERS);

    expect(refused.statusCode).toBe(401);
    expect(refused.json()).toMatchObject({
      code: 'STEP_UP_REQUIRED',
      params: { acr: 'pm-password', maxAge: 300 },
    });
    expect(back.statusCode, back.body).toBe(302);
    expect(back.headers.location).toBe('/sign');
    expect(browser.jar.get(SESSION_COOKIE)).not.toBe(before);
    expect(retried.statusCode, retried.body).toBe(200);
  });

  it('needs a live session', async () => {
    const s = await startAuthApp();

    const response = await new Browser(s).request('GET', '/api/auth/step-up?acr=pm-password');

    expect(response.statusCode).toBe(401);
  });

  it('refuses a level it does not know', async () => {
    const s = await startAuthApp();
    const browser = await signedInLongAgo(s);

    const response = await browser.request('GET', '/api/auth/step-up?acr=gold');

    expect(response.statusCode).toBe(400);
  });

  it('starts only as a page navigation', async () => {
    const s = await startAuthApp();
    const browser = await signedInLongAgo(s);

    const response = await browser.request('GET', '/api/auth/step-up?acr=pm-password', {
      'sec-fetch-mode': 'no-cors',
      'sec-fetch-dest': 'image',
    });

    expect(response.statusCode).toBe(403);
  });

  describe('within one minute', () => {
    holdClockDuringEachTest();

    it('allows three starts a minute for one session', async () => {
      const s = await startAuthApp();
      const browser = await signedInLongAgo(s);
      const start = () => browser.request('GET', '/api/auth/step-up?acr=pm-password');

      const statuses = [];
      for (let i = 0; i < 4; i += 1) statuses.push((await start()).statusCode);

      expect(statuses).toEqual([302, 302, 302, 429]);
    });
  });

  it('provides the check that signing asks', async () => {
    const s = await startAuthApp();

    expect(s.app.get(STEP_UP_CHECK, { strict: false })).toBeInstanceOf(StepUpService);
  });
});

describe('a step-up that fails over HTTP', () => {
  it('goes back to its page with the mark, keeps the session and clears the transaction cookie', async () => {
    const s = await startAuthApp();
    const browser = await signedInLongAgo(s);
    const session = browser.jar.get(SESSION_COOKIE);
    const start = await browser.request('GET', '/api/auth/step-up?acr=pm-password&return_to=/sign');
    const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';

    const back = await browser.request(
      'GET',
      `/api/auth/callback?error=access_denied&state=${state}`,
    );

    expect(back.statusCode).toBe(302);
    expect(back.headers.location).toBe('/sign?step_up=failed');
    expect(String(back.headers['set-cookie'])).toMatch(/__Host-pm_tx_[^=]+=;[^,]*Max-Age=0/);
    expect(browser.jar.get(SESSION_COOKIE)).toBe(session);
  });
});

const NAVIGATION = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };

describe('a refused page navigation', () => {
  holdClockDuringEachTest();

  it('goes back to the page with the minutes to wait, not to raw JSON', async () => {
    const s = await startAuthApp();
    const browser = await signedInLongAgo(s);
    const start = () =>
      browser.request('GET', '/api/auth/step-up?acr=pm-password&return_to=/sign', NAVIGATION);
    for (let i = 0; i < 3; i += 1) await start();

    const fourth = await start();

    expect(fourth.statusCode, fourth.body).toBe(302);
    expect(fourth.headers.location).toBe('/sign?step_up=wait&retry_in=1');
  });

  it('goes back to the page marked as failed when the session is gone', async () => {
    const s = await startAuthApp();

    const response = await new Browser(s).request(
      'GET',
      '/api/auth/step-up?acr=pm-password&return_to=/sign',
      NAVIGATION,
    );

    expect(response.statusCode, response.body).toBe(302);
    expect(response.headers.location).toBe('/sign?step_up=failed');
  });

  it('lands on the sign-in failure page from the sign-in route', async () => {
    const s = await startAuthApp();
    const browser = await signedInLongAgo(s);
    const start = () => browser.request('GET', '/api/auth/login', NAVIGATION);
    let response = await start();
    for (let i = 0; i < 6 && response.headers.location?.includes('openid-connect'); i += 1) {
      response = await start();
    }

    expect(response.statusCode, response.body).toBe(302);
    expect(response.headers.location).toBe('/login-failed?code=RATE_LIMITED&retry_in=1');
  });
});
