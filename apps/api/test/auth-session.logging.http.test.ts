import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../src/modules/auth-session/domain/cookies.js';
import { Browser, ORIGIN, closeAuthApps, startAuthApp } from './support/auth-session-harness.js';

// A file of its own: nestjs-pino keeps the first root logger of the process, so the capture
// must be in place before any other application of this file is built.
afterEach(closeAuthApps);

const SUBJECT = 'subject-1';
/** A documentation address (RFC 5737), so it can be searched for in the logs. */
const CLIENT_ADDRESS = '203.0.113.77';

interface RequestLine {
  readonly req?: { readonly url?: string };
  readonly res?: unknown;
}

describe('what the logs hold', () => {
  it('has no token, code, session id, secret or client address, on success or failure', async () => {
    const lines: string[] = [];
    const s = await startAuthApp({ LOG_LEVEL: 'trace' }, { write: (line) => lines.push(line) });
    s.identities.link(SUBJECT, [randomUUID()]);
    const browser = new Browser(s);
    const from = CLIENT_ADDRESS;
    const sensitive = new Set<string>([from]);
    const login = await browser.request('GET', '/api/auth/login', {}, from);
    const target = new URL(String(login.headers.location));
    for (const value of browser.jar.values()) sensitive.add(value);
    const code = s.idp.issueCode({
      sub: SUBJECT,
      nonce: target.searchParams.get('nonce') ?? '',
      challenge: target.searchParams.get('code_challenge') ?? '',
    });
    const state = target.searchParams.get('state') ?? '';
    const url = `/api/auth/callback?code=${code}&state=${state}`;
    sensitive
      .add(code)
      .add(state)
      .add(target.searchParams.get('nonce') ?? '');
    await browser.request('GET', url, {}, from);
    sensitive.add(browser.jar.get(SESSION_COOKIE) ?? '');
    for (const token of s.idp.refreshTokens.keys()) sensitive.add(token);
    await browser.request('GET', url, {}, from);
    await browser.request('GET', '/api/auth/session', {}, from);
    await browser.request('GET', '/api/auth/sessions', {}, from);
    await browser.request('POST', '/api/auth/logout', {}, from);
    s.idp.failTokenEndpoint = true;
    const failing = new Browser(s);
    const second = await failing.request('GET', '/api/auth/login', {}, from);
    const retry = new URL(String(second.headers.location));
    const badCode = s.idp.issueCode({ sub: SUBJECT, nonce: 'n', challenge: 'c' });
    const badState = retry.searchParams.get('state') ?? '';
    sensitive.add(badCode).add(badState);
    await failing.request('GET', `/api/auth/callback?code=${badCode}&state=${badState}`, {}, from);
    s.idp.failLogoutWith = 'down';
    await browser.request('POST', '/api/auth/logout', { 'x-pm-csrf': '1', origin: ORIGIN }, from);
    s.store.failWith(new Error('down'));
    await browser.request('GET', '/api/auth/session', {}, from);

    const output = lines.join('');
    // The request lines themselves are written, with the redirect target cut at its query.
    const redirect = lines
      .map((line) => JSON.parse(line) as RequestLine)
      .find((line) => line.req?.url === '/api/auth/login' && line.res !== undefined);
    expect(redirect?.res).toMatchObject({
      statusCode: 302,
      headers: { location: 'https://idp.example.test/realms/pm/protocol/openid-connect/auth' },
    });
    expect(output).toContain('auth.login.success');
    expect(output).toContain('auth.sign_in_failed');
    const leaked = [...sensitive].filter((value) => value !== '' && output.includes(value));
    expect(leaked).toEqual([]);
    expect(output).not.toMatch(/eyJ[\w-]+\.[\w-]+\.[\w-]+/);
    expect(output).not.toContain('http-test-only-value');
  });
});
