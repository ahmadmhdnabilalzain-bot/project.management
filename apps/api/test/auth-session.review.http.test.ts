import { randomUUID } from 'node:crypto';
import { get } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseTenantAuditChain } from '../src/modules/auth-session/adapters/tenant-audit-chain.js';
import type { AuthAuditEvent } from '../src/modules/auth-session/ports/auth-audit.port.js';
import {
  Browser,
  closeAuthApps,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { holdClockDuringEachTest } from './support/hold-clock.js';

/** Behaviour required by the independent security review of slice 1. */
afterEach(async () => {
  vi.restoreAllMocks();
  await closeAuthApps();
});

async function linkedApp(subject: string): Promise<{ s: StartedAuthApp; tenant: string }> {
  const s = await startAuthApp();
  const tenant = randomUUID();
  s.identities.link(subject, [tenant]);
  return { s, tenant };
}

/** Runs the callback over a real socket, where Node itself validates the header characters. */
async function callbackOverSocket(s: StartedAuthApp, subject: string, returnTo: string) {
  const browser = new Browser(s);
  const login = await browser.request('GET', `/api/auth/login?return_to=${returnTo}`);
  const target = new URL(String(login.headers.location));
  const code = s.idp.issueCode({
    sub: subject,
    nonce: target.searchParams.get('nonce') ?? '',
    challenge: target.searchParams.get('code_challenge') ?? '',
  });
  await s.app.listen(0, '127.0.0.1');
  const { port } = s.app.getHttpServer().address() as { port: number };
  return new Promise<{ status: number; location: string }>((resolve, reject) => {
    get(
      {
        host: '127.0.0.1',
        port,
        path: `/api/auth/callback?code=${code}&state=${target.searchParams.get('state') ?? ''}`,
        headers: { cookie: browser.cookieHeader },
      },
      (response) => {
        response.resume();
        resolve({
          status: response.statusCode ?? 0,
          location: response.headers.location ?? '',
        });
      },
    ).on('error', reject);
  });
}

describe('return_to outside ASCII', () => {
  it.each([
    [
      'an Arabic path',
      encodeURIComponent('/projects/مشروع'),
      `/projects/${encodeURIComponent('مشروع')}`,
    ],
    ['a line separator', encodeURIComponent('/\u2028x'), '/%E2%80%A8x'],
    // A lone surrogate is not valid UTF-8, so it can only reach the server as these bytes.
    ['a lone surrogate', '%2Fa%ED%A0%80b', undefined],
  ])('redirects to the encoded form of %s', async (_label, query, expected) => {
    const { s } = await linkedApp('sub-encoded');

    const response = await callbackOverSocket(s, 'sub-encoded', query);

    expect(response.status).toBe(302);
    expect(response.location).toMatch(/^\/[\x21-\x7e]*$/);
    expect(response.location.startsWith('//')).toBe(false);
    if (expected !== undefined) {
      expect(response.location).toBe(expected);
    }
  });
});

describe('the tenant audit chain', () => {
  function captureChain() {
    const entries: { tenantId: string; event: AuthAuditEvent }[] = [];
    vi.spyOn(DatabaseTenantAuditChain.prototype, 'record').mockImplementation((tenantId, event) => {
      entries.push({ tenantId, event });
      return Promise.resolve();
    });
    return entries;
  }
  const revoked = (entries: ReturnType<typeof captureChain>) =>
    entries.filter((entry) => entry.event.name === 'auth.session.revoked');

  it('records logout with the user as actor', async () => {
    const entries = captureChain();
    const { s, tenant } = await linkedApp('sub-chain');
    const browser = new Browser(s);
    await browser.signIn('sub-chain');

    await browser.csrf('POST', '/api/auth/logout');

    const logout = entries.find((entry) => entry.event.name === 'auth.logout');
    expect(logout?.tenantId).toBe(tenant);
    expect(logout?.event.userId).toEqual(expect.any(String));
  });

  it('records a revoke of one device and of all other devices', async () => {
    const entries = captureChain();
    const { s, tenant } = await linkedApp('sub-devices');
    const other = new Browser(s);
    await other.signIn('sub-devices');
    const browser = new Browser(s);
    await browser.signIn('sub-devices');
    const list = (await browser.request('GET', '/api/auth/sessions')).json<{
      sessions: { sessionRef: string; current: boolean }[];
    }>();
    const target = list.sessions.find((session) => !session.current)?.sessionRef ?? '';

    await browser.csrf('DELETE', `/api/auth/sessions/${target}`);
    await browser.csrf('DELETE', '/api/auth/sessions');

    expect(revoked(entries)).toHaveLength(2);
    for (const entry of revoked(entries)) {
      expect(entry.tenantId).toBe(tenant);
      expect(entry.event.userId).toEqual(expect.any(String));
    }
  });

  it('records a cap eviction', async () => {
    const entries = captureChain();
    const { s, tenant } = await linkedApp('sub-cap');

    for (let i = 0; i < 6; i += 1) {
      await new Browser(s).signIn('sub-cap');
    }

    expect(revoked(entries)).toHaveLength(1);
    expect(revoked(entries)[0]).toMatchObject({ tenantId: tenant });
    expect(revoked(entries)[0]?.event.userId).toEqual(expect.any(String));
  });
});

describe('sign-in started by another site', () => {
  it.each([
    ['an image', { 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' }],
    ['a frame', { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' }],
    ['a script fetch', { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }],
  ])('is refused for %s before the limiter counts it', async (_label, headers) => {
    const s = await startAuthApp();
    const browser = new Browser(s);
    const counted = vi.spyOn(s.store, 'incrementWindow');

    const response = await browser.request('GET', '/api/auth/login', headers);

    expect(response.statusCode).toBe(403);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(counted.mock.calls.filter(([key]) => key.includes('login:ip'))).toEqual([]);
  });

  it('is accepted for a navigation, and without Sec-Fetch headers', async () => {
    const s = await startAuthApp();
    const navigation = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };

    expect((await new Browser(s).request('GET', '/api/auth/login', navigation)).statusCode).toBe(
      302,
    );
    expect((await new Browser(s).request('GET', '/api/auth/login')).statusCode).toBe(302);
  });
});

describe('a site office behind one address', () => {
  holdClockDuringEachTest();

  it('lets 100 people start signing in within a minute', async () => {
    const s = await startAuthApp();
    const statuses = new Set<number>();

    for (let i = 0; i < 100; i += 1) {
      statuses.add((await new Browser(s).request('GET', '/api/auth/login')).statusCode);
    }

    expect([...statuses]).toEqual([302]);
  });

  it('still limits the callback from one address', async () => {
    const s = await startAuthApp();
    let location = '';

    for (let i = 0; i <= 300; i += 1) {
      const response = await new Browser(s).request('GET', '/api/auth/callback?state=x&code=y');
      location = String(response.headers.location);
    }

    expect(location).toBe('/login-failed?code=RATE_LIMITED');
  });
});

describe('the callback limit per sign-in attempt', () => {
  holdClockDuringEachTest();

  it('refuses the sixth callback for one state', async () => {
    const s = await startAuthApp();
    const browser = new Browser(s);
    let location = '';

    for (let i = 0; i < 6; i += 1) {
      const response = await browser.request('GET', '/api/auth/callback?state=same&code=y');
      location = String(response.headers.location);
    }

    expect(location).toBe('/login-failed?code=RATE_LIMITED');
  });
});

describe('a refused sign-in', () => {
  it.each([
    ['a token exchange failure', 'exchange'],
    ['an invalid ID token', 'nonce'],
  ])('leaves no provider session behind after %s', async (_label, fault) => {
    const s = await startAuthApp();
    const browser = new Browser(s);
    const login = await browser.request('GET', '/api/auth/login');
    const target = new URL(String(login.headers.location));
    const code = s.idp.issueCode({
      sub: 'sub-x',
      nonce: fault === 'nonce' ? 'wrong' : (target.searchParams.get('nonce') ?? ''),
      challenge: target.searchParams.get('code_challenge') ?? '',
    });
    s.idp.failTokenEndpoint = fault === 'exchange';

    await browser.request(
      'GET',
      `/api/auth/callback?code=${code}&state=${target.searchParams.get('state') ?? ''}`,
    );

    expect([...s.idp.refreshTokens.keys()]).toEqual(s.idp.endedRefreshTokens);
  });

  it('ends the identity provider session it had just opened', async () => {
    const s = await startAuthApp();

    const response = await new Browser(s).signIn('nobody-linked');

    expect(response.headers.location).toBe('/login-failed?code=IDENTITY_NOT_LINKED');
    expect(s.idp.endedRefreshTokens).toHaveLength(1);
    expect([...s.idp.refreshTokens.keys()]).toEqual(s.idp.endedRefreshTokens);
  });
});
