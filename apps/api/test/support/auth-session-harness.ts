import type { Type } from '@nestjs/common';
import { SESSION_COOKIE } from '../../src/modules/auth-session/domain/cookies.js';
import { randomBytes } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { PARAMS_PROVIDER_TOKEN } from 'nestjs-pino';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../../src/bootstrap/configure-http-app.js';
import { INVITATION_ACCEPTANCE } from '../../src/modules/auth-session/auth-session.tokens.js';
import { InMemorySessionStore } from '../../src/modules/auth-session/adapters/in-memory-session-store.js';
import { KeycloakOidcClient } from '../../src/modules/auth-session/adapters/keycloak-oidc-client.js';
import { OIDC_CLIENT } from '../../src/modules/auth-session/ports/oidc-client.port.js';
import { SESSION_STORE } from '../../src/modules/auth-session/ports/session-store.port.js';
import { IdentityRepository } from '../../src/modules/auth-session/repositories/identity.repository.js';
import { SessionKeyRepository } from '../../src/modules/auth-session/repositories/session-key.repository.js';
import { SessionProjectService } from '../../src/modules/auth-session/services/session-project.service.js';
import { FakeIdp } from '../../src/modules/auth-session/testing/fake-idp.js';
import {
  FakeIdentities,
  FakeInvitations,
  ISSUER,
  CLIENT_ID,
} from '../../src/modules/auth-session/testing/flow-harness.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { Database } from '../../src/platform/database/database.js';
import { createLoggerOptions } from '../../src/platform/logging/logger-options.js';
import { testConfig } from './attachments-fixtures.js';
import { ObjectStorage } from '../../src/platform/storage/index.js';

export { ISSUER };
export const ORIGIN = 'https://app.example.test';
const AUTH_ENV = {
  PUBLIC_ORIGIN: ORIGIN,
  OIDC_ISSUER_URL: ISSUER,
  OIDC_CLIENT_ID: CLIENT_ID,
  OIDC_CLIENT_SECRET: 'http-test-only-value',
  SESSION_VALKEY_URL: 'redis://unused:6379',
  SESSION_LOCAL_KEK: randomBytes(32).toString('base64'),
  AUTH_IP_PEPPER: 'http-test-pepper-of-sixteen-chars',
};

const started: NestFastifyApplication[] = [];

/** Call from `afterEach`: closes every application `startAuthApp` built. */
export async function closeAuthApps(): Promise<void> {
  await Promise.all(started.splice(0).map((app) => app.close()));
}

/** Where the application's log lines go, for asserting on what they hold. */
export interface LogCapture {
  write(line: string): void;
}

/**
 * The real application over in-memory session, key and identity stores and a fake provider. Given
 * a `database`, the identity and key tables are the real ones.
 */
export async function startAuthApp(
  env: Record<string, string> = {},
  logs?: LogCapture,
  database?: Database,
  /** Routes of the test's own, behind the same guards as the product's. */
  extraModules: readonly Type[] = [],
  /** A stand-in for object storage, where a test confirms uploads. */
  storage?: ObjectStorage,
) {
  const config = testConfig({ ...AUTH_ENV, ...env });
  const store = new InMemorySessionStore();
  const idp = new FakeIdp({ issuer: ISSUER, clientId: CLIENT_ID, now: () => Date.now() });
  const identities = new FakeIdentities();
  const keyRows: { kid: string; wrappedDek: Buffer; provider: string }[] = [];
  const builder = Test.createTestingModule({
    imports: [AppModule.register(config), ...extraModules],
  });
  if (logs !== undefined) {
    builder
      .overrideProvider(PARAMS_PROVIDER_TOKEN)
      .useValue({ pinoHttp: [createLoggerOptions(config), logs] });
  }
  builder
    .overrideProvider(SESSION_STORE)
    .useValue(store)
    .overrideProvider(OIDC_CLIENT)
    .useValue(
      new KeycloakOidcClient(
        { issuer: ISSUER, clientId: CLIENT_ID, clientSecret: 'x', clockLeewaySeconds: 30 },
        { fetch: idp.fetch },
      ),
    );
  if (storage !== undefined) builder.overrideProvider(ObjectStorage).useValue(storage);
  const invitations = new FakeInvitations(identities);
  if (database === undefined) {
    builder.overrideProvider(INVITATION_ACCEPTANCE).useValue(invitations);
    builder.overrideProvider(SessionProjectService).useValue({
      find: () => Promise.resolve({ displayName: 'Person', locale: 'en', organisations: [] }),
    });
    builder
      .overrideProvider(Database)
      .useValue({ withTenant: (_t: string, fn: (tx: unknown) => Promise<unknown>) => fn({}) })
      // The tenant chain has nowhere to write here; the database tests read the real one.
      .overrideProvider(AuditWriter)
      .useValue({ record: () => Promise.resolve({ seq: 1, hash: '' }) })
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
      });
  } else {
    // The caller owns the pool, so closing the app must not end it.
    builder
      .overrideProvider(Database)
      .useValue(Object.assign(Object.create(database), { onApplicationShutdown: () => undefined }));
  }
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  started.push(app);
  await configureHttpApp(app, config);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return { invitations, app, store, idp, identities };
}

export type StartedAuthApp = Awaited<ReturnType<typeof startAuthApp>>;

/** A minimal browser: keeps cookies between requests. */
export class Browser {
  readonly jar = new Map<string, string>();
  constructor(private readonly s: StartedAuthApp) {}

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
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    headers: Record<string, string> = {},
    remoteAddress?: string,
    payload?: object,
  ) {
    const response = await this.s.app.inject({
      method,
      url,
      ...(remoteAddress === undefined ? {} : { remoteAddress }),
      ...(payload === undefined ? {} : { payload }),
      headers: { ...headers, ...(this.jar.size > 0 ? { cookie: this.cookieHeader } : {}) },
    });
    this.absorb(response.headers['set-cookie']);
    return response;
  }

  csrf(method: 'POST' | 'DELETE', url: string) {
    return this.request(method, url, { 'x-pm-csrf': '1', origin: ORIGIN });
  }

  csrfJson(method: 'POST', url: string, payload: object) {
    return this.request(method, url, { 'x-pm-csrf': '1', origin: ORIGIN }, undefined, payload);
  }

  /** Full sign-in through the fake identity provider. Returns the callback response. */
  async signIn(
    subject: string,
    returnTo = '/',
    authTime?: number | 'omit',
    /** Like a redirect from another site: the `SameSite=Strict` session cookie stays behind. */
    options: { crossSiteReturn?: boolean } = {},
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
    if (options.crossSiteReturn === true) {
      this.jar.delete(SESSION_COOKIE);
    }
    return this.request(
      'GET',
      `/api/auth/callback?code=${code}&state=${target.searchParams.get('state') ?? ''}`,
    );
  }
}

/** What Keycloak sends for a back-channel logout: a form, no cookie, no origin, no CSRF header. */
export const postLogoutToken = (s: StartedAuthApp, logoutToken: string) =>
  s.app.inject({
    method: 'POST',
    url: '/api/auth/backchannel-logout',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ logout_token: logoutToken }).toString(),
  });
