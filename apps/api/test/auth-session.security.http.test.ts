import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../src/modules/auth-session/domain/cookies.js';
import {
  Browser,
  ORIGIN,
  type StartedAuthApp,
  closeAuthApps,
  startAuthApp,
} from './support/auth-session-harness.js';

afterEach(closeAuthApps);

const SUBJECT = 'subject-1';

async function appWithPeople(): Promise<StartedAuthApp> {
  const s = await startAuthApp();
  s.identities.link(SUBJECT, [randomUUID()]);
  s.identities.link('attacker', [randomUUID()]);
  return s;
}

/** Starts a sign-in and returns the callback URL the provider would send this browser to. */
async function callbackFor(s: StartedAuthApp, browser: Browser, subject: string): Promise<string> {
  const login = await browser.request('GET', '/api/auth/login');
  const target = new URL(String(login.headers.location));
  const code = s.idp.issueCode({
    sub: subject,
    nonce: target.searchParams.get('nonce') ?? '',
    challenge: target.searchParams.get('code_challenge') ?? '',
  });
  return `/api/auth/callback?code=${code}&state=${target.searchParams.get('state') ?? ''}`;
}

const signedIn = async (browser: Browser): Promise<boolean> =>
  (await browser.request('GET', '/api/auth/session')).json<{ authenticated: boolean }>()
    .authenticated;

const tokenRequests = (s: StartedAuthApp): number =>
  s.idp.requests.filter((request) => request.url.endsWith('/token')).length;

describe('session fixation', () => {
  it('never adopts a session id that the browser brought with it', async () => {
    const s = await appWithPeople();
    const browser = new Browser(s);
    browser.jar.set(SESSION_COOKIE, 'planted-session-id');

    await browser.signIn(SUBJECT);

    expect(browser.jar.get(SESSION_COOKIE)).toBeDefined();
    expect(browser.jar.get(SESSION_COOKIE)).not.toBe('planted-session-id');
    const planted = new Browser(s);
    planted.jar.set(SESSION_COOKIE, 'planted-session-id');
    expect(await signedIn(planted)).toBe(false);
  });

  it('ends a session planted in the browser when another person signs in over it', async () => {
    const s = await appWithPeople();
    const attacker = new Browser(s);
    await attacker.signIn('attacker');
    const planted = attacker.jar.get(SESSION_COOKIE) ?? '';
    const victim = new Browser(s);
    victim.jar.set(SESSION_COOKIE, planted);

    await victim.signIn(SUBJECT);

    expect(await signedIn(attacker)).toBe(false);
    expect(await signedIn(victim)).toBe(true);
  });
});

describe('login CSRF', () => {
  it('refuses a callback in a browser that did not start the sign-in', async () => {
    const s = await appWithPeople();
    const attacker = new Browser(s);
    const url = await callbackFor(s, attacker, 'attacker');
    const victim = new Browser(s);

    const response = await victim.request('GET', url);

    expect(response.headers.location).toMatch(/\/login-failed\?code=/);
    expect(victim.jar.has(SESSION_COOKIE)).toBe(false);
    expect(tokenRequests(s)).toBe(0);
  });

  it('refuses a callback for another sign-in in a browser that has one of its own pending', async () => {
    const s = await appWithPeople();
    const url = await callbackFor(s, new Browser(s), 'attacker');
    const victim = new Browser(s);
    await callbackFor(s, victim, SUBJECT);

    const response = await victim.request('GET', url);

    expect(response.headers.location).toMatch(/\/login-failed\?code=/);
    expect(victim.jar.has(SESSION_COOKIE)).toBe(false);
    expect(tokenRequests(s)).toBe(0);
  });
});

describe('replayed callback', () => {
  it('refuses the second use, even with the transaction cookie restored', async () => {
    const s = await appWithPeople();
    const browser = new Browser(s);
    const url = await callbackFor(s, browser, SUBJECT);
    const transactionCookies = [...browser.jar];
    await browser.request('GET', url);
    const replayer = new Browser(s);
    for (const [name, value] of transactionCookies) replayer.jar.set(name, value);

    const response = await replayer.request('GET', url);

    expect(response.headers.location).toMatch(/\/login-failed\?code=/);
    expect(replayer.jar.has(SESSION_COOKIE)).toBe(false);
    expect(tokenRequests(s)).toBe(1);
  });
});

describe('redirect after sign-in', () => {
  it.each([
    'https://evil.example.test/',
    '//evil.example.test',
    '/\\evil.example.test',
    '/\t/evil.example.test',
    'javascript:alert(1)',
    '%2F%2Fevil.example.test',
  ])('stays on this origin for return_to %j', async (returnTo) => {
    const s = await appWithPeople();

    const response = await new Browser(s).signIn(SUBJECT, returnTo);

    expect(new URL(String(response.headers.location), ORIGIN).origin).toBe(ORIGIN);
  });
});
