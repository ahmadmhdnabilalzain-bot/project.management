import { randomBytes, randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../src/bootstrap/configure-http-app.js';
import { InMemorySessionStore } from '../src/modules/auth-session/adapters/in-memory-session-store.js';
import { KeycloakOidcClient } from '../src/modules/auth-session/adapters/keycloak-oidc-client.js';
import { OIDC_CLIENT } from '../src/modules/auth-session/ports/oidc-client.port.js';
import { SESSION_STORE } from '../src/modules/auth-session/ports/session-store.port.js';
import { IdentityRepository } from '../src/modules/auth-session/repositories/identity.repository.js';
import { SessionKeyRepository } from '../src/modules/auth-session/repositories/session-key.repository.js';
import { FakeIdp } from '../src/modules/auth-session/testing/fake-idp.js';
import {
  FakeIdentities,
  ISSUER,
  CLIENT_ID,
} from '../src/modules/auth-session/testing/flow-harness.js';
import { Database } from '../src/platform/database/database.js';
import { testConfig } from './support/attachments-fixtures.js';

const ORIGIN = 'https://app.example.test';
const AUTH_ENV = {
  PUBLIC_ORIGIN: ORIGIN,
  OIDC_ISSUER_URL: ISSUER,
  OIDC_CLIENT_ID: CLIENT_ID,
  OIDC_CLIENT_SECRET: 'http-test-only-value',
  SESSION_VALKEY_URL: 'redis://unused:6379',
  SESSION_LOCAL_KEK: randomBytes(32).toString('base64'),
  AUTH_IP_PEPPER: 'http-test-pepper-of-sixteen-chars',
};

let app: NestFastifyApplication | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function start(env: Record<string, string> = {}) {
  const config = testConfig({ ...AUTH_ENV, ...env });
  const store = new InMemorySessionStore();
  const idp = new FakeIdp({ issuer: ISSUER, clientId: CLIENT_ID, now: () => Date.now() });
  const identities = new FakeIdentities();
  const keyRows: { kid: string; wrappedDek: Buffer; provider: string }[] = [];
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue({ withTenant: (_t: string, fn: (tx: unknown) => Promise<unknown>) => fn({}) })
    .overrideProvider(SESSION_STORE)
    .useValue(store)
    .overrideProvider(OIDC_CLIENT)
    .useValue(
      new KeycloakOidcClient(
        { issuer: ISSUER, clientId: CLIENT_ID, clientSecret: 'x', clockLeewaySeconds: 30 },
        { fetch: idp.fetch },
      ),
    )
    .overrideProvider(IdentityRepository)
    .useValue(identities)
    .overrideProvider(SessionKeyRepository)
    .useValue({
      findActive: () => Promise.resolve(keyRows[0]),
      findByKid: (kid: string) => Promise.resolve(keyRows.find((r) => r.kid === kid)),
      insertActive: (kid: string, wrappedDek: Buffer, provider: string) => {
        const row = { kid, wrappedDek, provider };
        keyRows.push(row);
        return Promise.resolve(row);
      },
    })
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return { app, store, idp, identities };
}

type Started = Awaited<ReturnType<typeof start>>;

/** A minimal browser: keeps cookies between requests. */
class Browser {
  readonly jar = new Map<string, string>();
  constructor(private readonly s: Started) {}

  get cookieHeader(): string {
    return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  private absorb(setCookie: string | string[] | undefined): void {
    for (const line of [setCookie ?? []].flat()) {
      const [pair = '', ...attrs] = line.split('; ');
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      const gone = value === '' || attrs.some((a) => a.toLowerCase().startsWith('max-age=0'));
      if (gone) this.jar.delete(name);
      else this.jar.set(name, value);
    }
  }

  async request(
    method: 'GET' | 'POST' | 'DELETE',
    url: string,
    headers: Record<string, string> = {},
  ) {
    const response = await this.s.app.inject({
      method,
      url,
      headers: { ...headers, ...(this.jar.size > 0 ? { cookie: this.cookieHeader } : {}) },
    });
    this.absorb(response.headers['set-cookie']);
    return response;
  }

  csrf(method: 'POST' | 'DELETE', url: string) {
    return this.request(method, url, { 'x-pm-csrf': '1', origin: ORIGIN });
  }

  /** Full sign-in through the fake identity provider. Returns the callback response. */
  async signIn(
    subject: string,
    returnTo = '/',
    authTime?: number | 'omit',
  ): Promise<Awaited<ReturnType<Browser['request']>>> {
    const login = await this.request(
      'GET',
      `/api/auth/login?return_to=${encodeURIComponent(returnTo)}`,
    );
    const target = new URL(String(login.headers.location));
    const code = this.s.idp.issueCode({
      sub: subject,
      nonce: target.searchParams.get('nonce') ?? '',
      challenge: target.searchParams.get('code_challenge') ?? '',
      ...(authTime === undefined ? {} : { authTime }),
    });
    return this.request(
      'GET',
      `/api/auth/callback?code=${code}&state=${target.searchParams.get('state') ?? ''}`,
    );
  }
}

describe('auth-session HTTP API', () => {
  it('signs in end to end and serves the session without ever returning a token', async () => {
    const s = await start();
    s.identities.link('sub-http-1', [randomUUID()]);
    const browser = new Browser(s);

    const login = await browser.request('GET', '/api/auth/login?return_to=%2Fprojects');
    expect(login.statusCode).toBe(302);
    const url = new URL(String(login.headers.location));
    expect(url.origin + url.pathname).toBe(`${ISSUER}/protocol/openid-connect/auth`);
    const [txCookie] = [login.headers['set-cookie']].flat();
    expect(txCookie).toMatch(
      /^__Host-pm_tx_[0-9a-f]{16}=.+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$/,
    );

    const code = s.idp.issueCode({
      sub: 'sub-http-1',
      nonce: url.searchParams.get('nonce') ?? '',
      challenge: url.searchParams.get('code_challenge') ?? '',
    });
    const callback = await browser.request(
      'GET',
      `/api/auth/callback?code=${code}&state=${url.searchParams.get('state') ?? ''}`,
    );
    expect(callback.statusCode).toBe(302);
    expect(callback.headers.location).toBe('/projects');
    expect(callback.headers['cache-control']).toBe('no-store');
    const cookies = [callback.headers['set-cookie']].flat();
    const sid = cookies.find((c) => c?.startsWith('__Host-pm_sid='));
    expect(sid).toMatch(
      /^__Host-pm_sid=[A-Za-z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict$/,
    );
    expect(sid).not.toMatch(/Domain|Max-Age|Expires/i);

    const session = await browser.request('GET', '/api/auth/session');
    expect(session.statusCode).toBe(200);
    const body = session.json<Record<string, unknown>>();
    expect(body).toMatchObject({ authenticated: true });
    expect(JSON.stringify(body)).not.toMatch(/token|rt-|secret/i);
    expect(session.headers['cache-control']).toBe('no-store');
    expect(session.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('reports a visitor with no cookie as not authenticated', async () => {
    const s = await start();
    const response = await new Browser(s).request('GET', '/api/auth/session');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ authenticated: false });
  });

  it('sends a failed sign-in to /login-failed with an allow-listed code, and never to the provider', async () => {
    const s = await start();
    const response = await new Browser(s).request('GET', '/api/auth/callback?code=x&state=nope');
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe('/login-failed?code=LOGIN_TRANSACTION_INVALID');
  });

  it('sends a person with no tenant to /login-failed?code=IDENTITY_NOT_LINKED and sets no session cookie', async () => {
    const s = await start();
    const browser = new Browser(s);
    const response = await browser.signIn('sub-unlinked');
    expect(response.headers.location).toBe('/login-failed?code=IDENTITY_NOT_LINKED');
    expect([...browser.jar.keys()].some((k) => k === '__Host-pm_sid')).toBe(false);
  });

  describe('logout', () => {
    it('refuses a request without the CSRF header or with a foreign origin', async () => {
      const s = await start();
      const browser = new Browser(s);
      expect((await browser.request('POST', '/api/auth/logout')).statusCode).toBe(403);
      const foreign = await browser.request('POST', '/api/auth/logout', {
        'x-pm-csrf': '1',
        origin: 'https://evil.example.test',
      });
      expect(foreign.statusCode).toBe(403);
      expect(foreign.json()).toMatchObject({ code: 'CSRF_REJECTED' });
    });

    it('ends the provider session server to server, clears the cookie and client state', async () => {
      const s = await start();
      s.identities.link('sub-http-2', [randomUUID()]);
      const browser = new Browser(s);
      await browser.signIn('sub-http-2');

      const response = await browser.csrf('POST', '/api/auth/logout');

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ idpLogout: 'ended' });
      expect(response.headers['clear-site-data']).toBe('"cache", "storage"');
      expect([response.headers['set-cookie']].flat().join(';')).toMatch(
        /__Host-pm_sid=; .*Max-Age=0/,
      );
      expect(s.idp.endedRefreshTokens).toHaveLength(1);
      expect((await browser.request('GET', '/api/auth/session')).json()).toEqual({
        authenticated: false,
      });
    });

    it('is idempotent with no session', async () => {
      const s = await start();
      const response = await new Browser(s).csrf('POST', '/api/auth/logout');
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ idpLogout: 'already_ended' });
    });

    it('says when the provider could not be reached but still signs the user out', async () => {
      const s = await start();
      s.identities.link('sub-http-3', [randomUUID()]);
      const browser = new Browser(s);
      await browser.signIn('sub-http-3');
      s.idp.failLogoutWith = 'down';

      const response = await browser.csrf('POST', '/api/auth/logout');

      expect(response.json()).toEqual({ idpLogout: 'failed' });
      expect((await browser.request('GET', '/api/auth/session')).json()).toEqual({
        authenticated: false,
      });
    });
  });

  describe('device list', () => {
    it('lists the caller devices, marks the current one and never shows ids or addresses', async () => {
      const s = await start();
      s.identities.link('sub-http-4', [randomUUID()]);
      const first = new Browser(s);
      const second = new Browser(s);
      await first.signIn('sub-http-4');
      await second.signIn('sub-http-4');

      const response = await second.request('GET', '/api/auth/sessions');

      expect(response.statusCode).toBe(200);
      const { sessions } = response.json<{
        sessions: { current: boolean; sessionRef: string }[];
      }>();
      expect(sessions).toHaveLength(2);
      expect(sessions.filter((d) => d.current)).toHaveLength(1);
      expect(sessions.every((d) => /^[A-Za-z0-9_-]{16}$/.test(d.sessionRef))).toBe(true);
      expect(response.body).not.toMatch(/ipHash|"ip"|__Host|pm:sess/);
    });

    it('requires a session', async () => {
      const s = await start();
      expect((await new Browser(s).request('GET', '/api/auth/sessions')).statusCode).toBe(401);
    });

    it('revokes one other device and the evicted browser learns it was revoked', async () => {
      const s = await start();
      s.identities.link('sub-http-5', [randomUUID()]);
      const keep = new Browser(s);
      const drop = new Browser(s);
      await keep.signIn('sub-http-5');
      await drop.signIn('sub-http-5');
      const { sessions } = (await keep.request('GET', '/api/auth/sessions')).json<{
        sessions: { current: boolean; sessionRef: string }[];
      }>();
      const target = sessions.find((d) => !d.current);

      expect(
        (await keep.request('DELETE', `/api/auth/sessions/${target?.sessionRef ?? ''}`)).statusCode,
      ).toBe(403);
      const revoked = await keep.csrf('DELETE', `/api/auth/sessions/${target?.sessionRef ?? ''}`);
      expect(revoked.json()).toEqual({ revoked: 1 });
      const after = await drop.request('GET', '/api/auth/session');
      expect(after.statusCode).toBe(401);
      expect(after.json()).toMatchObject({ code: 'SESSION_REVOKED' });
    });

    it('answers 404 for a handle that is not one of the caller own sessions', async () => {
      const s = await start();
      s.identities.link('sub-http-6', [randomUUID()]);
      const browser = new Browser(s);
      await browser.signIn('sub-http-6');
      expect((await browser.csrf('DELETE', '/api/auth/sessions/AAAAAAAAAAAAAAAA')).statusCode).toBe(
        404,
      );
      expect((await browser.csrf('DELETE', '/api/auth/sessions/not-a-handle')).statusCode).toBe(
        404,
      );
    });

    it('revokes every other device', async () => {
      const s = await start();
      s.identities.link('sub-http-7', [randomUUID()]);
      const browsers = [new Browser(s), new Browser(s), new Browser(s)];
      for (const b of browsers) await b.signIn('sub-http-7');

      const response = await browsers[0]?.csrf('DELETE', '/api/auth/sessions');

      expect(response?.json()).toEqual({ revoked: 2 });
      expect((await browsers[0]?.request('GET', '/api/auth/session'))?.json()).toMatchObject({
        authenticated: true,
      });
      expect((await browsers[1]?.request('GET', '/api/auth/session'))?.statusCode).toBe(401);
    });
  });

  it('evicts the oldest device when a sixth signs in', async () => {
    const s = await start();
    s.identities.link('sub-http-8', [randomUUID()]);
    const browsers = Array.from({ length: 6 }, () => new Browser(s));
    for (const b of browsers) await b.signIn('sub-http-8');

    const oldest = await browsers[0]?.request('GET', '/api/auth/session');
    expect(oldest?.statusCode).toBe(401);
    expect(oldest?.json()).toMatchObject({ code: 'SESSION_REVOKED' });
    expect((await browsers[5]?.request('GET', '/api/auth/session'))?.json()).toMatchObject({
      authenticated: true,
    });
  });

  describe('recent sign-in for the device-revoke routes (ADR-0011 D12)', () => {
    const ROUTES = [
      ['revoke one', 'DELETE', '/api/auth/sessions/AAAAAAAAAAAAAAAA'],
      ['revoke all others', 'DELETE', '/api/auth/sessions'],
    ] as const;
    const nowSeconds = () => Math.floor(Date.now() / 1000);

    it.each(ROUTES)('%s refuses a stale sign-in with 401 STEP_UP_REQUIRED', async (_n, _m, url) => {
      const s = await start();
      s.identities.link('sub-stale', [randomUUID()]);
      const browser = new Browser(s);
      await browser.signIn('sub-stale', '/', nowSeconds() - 3_600);

      const response = await browser.csrf('DELETE', url);

      expect(response.statusCode).toBe(401);
      expect(response.json()).toMatchObject({ code: 'STEP_UP_REQUIRED' });
    });

    it.each(ROUTES)('%s treats a missing auth_time as stale', async (_n, _m, url) => {
      const s = await start();
      s.identities.link('sub-noauth', [randomUUID()]);
      const browser = new Browser(s);
      await browser.signIn('sub-noauth', '/', 'omit');

      const response = await browser.csrf('DELETE', url);

      expect(response.statusCode).toBe(401);
      expect(response.json()).toMatchObject({ code: 'STEP_UP_REQUIRED' });
    });

    it.each(ROUTES)('%s accepts a fresh sign-in', async (_n, _m, url) => {
      const s = await start();
      s.identities.link('sub-fresh', [randomUUID()]);
      const browser = new Browser(s);
      await browser.signIn('sub-fresh', '/', nowSeconds());

      const response = await browser.csrf('DELETE', url);

      // The handle in the first route is not one of the caller own sessions: 404 proves the
      // step-up check passed. The second route succeeds with nothing to revoke.
      expect(response.statusCode).toBe(url.endsWith('AAAAAAAAAAAAAAAA') ? 404 : 200);
    });

    it('lets the configured window decide: just inside passes, just outside fails', async () => {
      const s = await start();
      s.identities.link('sub-edge', [randomUUID()]);
      const inside = new Browser(s);
      await inside.signIn('sub-edge', '/', nowSeconds() - 240);
      expect((await inside.csrf('DELETE', '/api/auth/sessions')).statusCode).toBe(200);

      const outside = new Browser(s);
      await outside.signIn('sub-edge', '/', nowSeconds() - 360);
      expect((await outside.csrf('DELETE', '/api/auth/sessions')).statusCode).toBe(401);
    });
  });

  describe('failure modes', () => {
    it.each([
      ['revoke one', '/api/auth/sessions/AAAAAAAAAAAAAAAA', 30],
      ['revoke all others', '/api/auth/sessions', 10],
    ] as const)('rate-limits %s before it checks CSRF', async (_name, url, perIpLimit) => {
      const s = await start();
      const browser = new Browser(s);
      const statuses: number[] = [];
      for (let i = 0; i <= perIpLimit; i += 1) {
        statuses.push((await browser.request('DELETE', url)).statusCode);
      }
      expect(statuses.slice(0, perIpLimit).every((code) => code === 403)).toBe(true);
      expect(statuses[perIpLimit]).toBe(429);
    });

    it('rate-limits before it checks CSRF, so forged requests cannot be sent without limit', async () => {
      const s = await start();
      const browser = new Browser(s);
      const statuses: number[] = [];
      for (let i = 0; i < 11; i += 1) {
        statuses.push((await browser.request('POST', '/api/auth/logout')).statusCode);
      }
      expect(statuses.slice(0, 10).every((code) => code === 403)).toBe(true);
      expect(statuses[10]).toBe(429);
    });

    it('answers 503 SESSION_STORE_UNAVAILABLE for every endpoint when the store is down, never "signed out"', async () => {
      const s = await start();
      s.store.failWith(new Error('down'));
      const browser = new Browser(s);

      for (const [method, url] of [
        ['GET', '/api/auth/session'],
        ['GET', '/api/auth/login'],
      ] as const) {
        const response = await browser.request(method, url);
        expect(response.statusCode, url).toBe(503);
        expect(response.json()).toMatchObject({ code: 'SESSION_STORE_UNAVAILABLE' });
      }
    });

    it('answers 429 with Retry-After once an address is over its limit', async () => {
      const s = await start();
      const browser = new Browser(s);
      let last;
      for (let i = 0; i < 21; i += 1) {
        browser.jar.clear();
        last = await browser.request('GET', '/api/auth/login');
      }
      expect(last?.statusCode).toBe(429);
      expect(last?.json()).toMatchObject({ code: 'RATE_LIMITED' });
      expect(Number(last?.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('answers 429 for a sixth transaction cookie in one browser', async () => {
      const s = await start();
      const browser = new Browser(s);
      for (let i = 0; i < 5; i += 1) {
        expect((await browser.request('GET', '/api/auth/login')).statusCode).toBe(302);
      }
      expect((await browser.request('GET', '/api/auth/login')).statusCode).toBe(429);
    });

    it('answers LOGIN_BUSY when too many sign-ins are pending', async () => {
      const s = await start({ MAX_PENDING_LOGIN_TX: '10' });
      for (let i = 0; i < 10; i += 1) {
        await new Browser(s).request('GET', '/api/auth/login');
      }
      const response = await new Browser(s).request('GET', '/api/auth/login');
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({ code: 'LOGIN_BUSY' });
      expect(response.headers['retry-after']).toBeDefined();
    });
  });
});
