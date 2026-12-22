import { VirusScanner } from '../src/modules/attachments/scan/virus-scanner.js';
import { ScriptedScanner } from './support/attachments-fixtures.js';
import { KEY_PORT } from '../src/platform/crypto/crypto.tokens.js';
import { Test } from '@nestjs/testing';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { ALL_ROUTES, problemDetailsSchema, readinessResponseSchema } from '@pm/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  API_PREFIX,
  configureHttpApp,
  createFastifyAdapter,
} from '../src/bootstrap/configure-http-app.js';
import { KEY_STORE } from '../src/platform/crypto/key-store/key-store.js';
import { loadConfig } from '../src/config/index.js';
import { getRequestContext } from '../src/platform/context/request-context.js';
import { InMemorySessionStore } from '../src/modules/auth-session/adapters/in-memory-session-store.js';
import { SESSION_KEY_PROVIDER } from '../src/modules/auth-session/ports/session-key-provider.port.js';
import { SESSION_STORE } from '../src/modules/auth-session/ports/session-store.port.js';
import { Database } from '../src/platform/database/database.js';
import { InstallationMonitor } from '../src/platform/installation/index.js';

const baseEnvironment = {
  DATABASE_URL: 'postgres://pm_app:pw-fixture@localhost:5432/pm',
  LOG_LEVEL: 'silent',
  // Dummy values: storage is mandatory when NODE_ENV=production.
  S3_REGION: 'auto',
  S3_BUCKET: 'pm-files',
  S3_ACCESS_KEY_ID: 'test-key-id',
  S3_SECRET_ACCESS_KEY: 'test-secret-value',
  S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
  S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
};

/** Browser-session settings (ADR-0011), for the tests that need the auth routes mounted. */
const authEnvironment = {
  PUBLIC_ORIGIN: 'https://app.example.test',
  OIDC_ISSUER_URL: 'https://idp.example.test/realms/pm',
  OIDC_CLIENT_ID: 'pm-web',
  OIDC_CLIENT_SECRET: 'app-test-only-value',
  SESSION_VALKEY_URL: 'redis://unused:6379',
  SESSION_LOCAL_KEK: Buffer.alloc(32, 7).toString('base64'),
  AUTH_IP_PEPPER: 'app-test-pepper-of-sixteen-chars',
};

async function startApp(options: {
  databaseUp: boolean;
  nodeEnv?: 'production' | 'test';
  trustProxyHops?: number;
  auth?: boolean;
}) {
  const config = loadConfig({
    ...baseEnvironment,
    ...(options.auth === true || options.nodeEnv === 'production' ? authEnvironment : {}),
    // The local key provider is refused in production; there is no key store here, so the store and
    // the provider are overridden below.
    ...(options.nodeEnv === 'production'
      ? {
          SESSION_KEY_PROVIDER: 'managed',
          KEY_STORE_URL: 'https://unused:8200',
          SESSION_KEY_STORE_TOKEN_FILE: '/unused',
          CRYPTO_KEY_PROVIDER: 'transit',
          DATA_KEY_STORE_TOKEN_FILE: '/unused-data',
        }
      : {}),
    NODE_ENV: options.nodeEnv ?? 'test',
    // Production refuses to start without an explicit profile (see app-config.ts).
    ...(options.nodeEnv === 'production'
      ? { DEPLOYMENT_PROFILE: 'production', TELEMETRY_MODE: 'off' }
      : {}),
    TRUST_PROXY_HOPS: String(options.trustProxyHops ?? 0),
  });
  const databaseStub = {
    installation: new InstallationMonitor(() => Promise.resolve()),
    ping: () =>
      options.databaseUp ? Promise.resolve() : Promise.reject(new Error('connection refused')),
  };
  let builder = Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue(databaseStub)
    // No real scanner runs here, so a production profile refuses to start without a double.
    .overrideProvider(VirusScanner)
    .useValue(new ScriptedScanner());
  if (options.auth === true || options.nodeEnv === 'production') {
    builder = builder
      .overrideProvider(SESSION_STORE)
      .useValue(new InMemorySessionStore())
      .overrideProvider(SESSION_KEY_PROVIDER)
      .useValue({})
      .overrideProvider(KEY_STORE)
      .useValue({ sessions: null, personData: null })
      .overrideProvider(KEY_PORT)
      .useValue({});
  }
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  // Test-only probe so tests can observe the address Fastify resolved for a request.
  app
    .getHttpAdapter()
    .getInstance()
    .get('/__client-ip', (request) => ({ ip: request.ip }));
  // Test-only probe: the address the logging context carries (what every log line gets).
  app
    .getHttpAdapter()
    .getInstance()
    .get('/__client-ctx', () => ({ clientIp: getRequestContext()?.clientIp }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

let app: NestFastifyApplication | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('HTTP surface', () => {
  it('GET /api/health returns the liveness body', async () => {
    app = await startApp({ databaseUp: true });

    const response = await app.inject({ method: 'GET', url: '/api/health' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('echoes a well-formed inbound x-request-id', async () => {
    app = await startApp({ databaseUp: true });

    const response = await app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { 'x-request-id': 'trace-abc-123' },
    });

    expect(response.headers['x-request-id']).toBe('trace-abc-123');
  });

  it('generates a request id when none is sent, and replaces a malformed one', async () => {
    app = await startApp({ databaseUp: true });

    const generated = await app.inject({ method: 'GET', url: '/api/health' });
    const replaced = await app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { 'x-request-id': 'bad id!' },
    });

    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(replaced.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('answers 404 Problem Details for the old, unprefixed probe paths', async () => {
    app = await startApp({ databaseUp: true });

    for (const url of ['/health', '/ready', '/openapi.json']) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode, url).toBe(404);
      expect(response.headers['content-type'], url).toContain('application/problem+json');
      expect(problemDetailsSchema.parse(response.json()).code, url).toBe('NOT_FOUND');
    }
  });

  it('GET /api/ready returns 200 when the database is reachable', async () => {
    app = await startApp({ databaseUp: true });

    const response = await app.inject({ method: 'GET', url: '/api/ready' });

    expect(response.statusCode).toBe(200);
    expect(readinessResponseSchema.parse(response.json())).toEqual({
      status: 'ready',
      checks: { database: 'up' },
    });
  });

  it('GET /api/ready returns 503 and reports the database as down when it is unreachable', async () => {
    app = await startApp({ databaseUp: false });

    const response = await app.inject({ method: 'GET', url: '/api/ready' });

    expect(response.statusCode).toBe(503);
    expect(readinessResponseSchema.parse(response.json())).toEqual({
      status: 'not_ready',
      checks: { database: 'down' },
    });
  });

  it('returns problem+json with the request id for an unknown route', async () => {
    app = await startApp({ databaseUp: true });

    const response = await app.inject({
      method: 'GET',
      url: '/nope?x=1',
      headers: { 'x-request-id': 'req-404' },
    });

    expect(response.statusCode).toBe(404);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(response.json())).toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
      requestId: 'req-404',
      instance: '/nope',
    });
  });

  it('returns fixed wording, not the parser message, for malformed JSON', async () => {
    app = await startApp({ databaseUp: true });

    const response = await app.inject({
      method: 'POST',
      url: '/api/health',
      headers: { 'content-type': 'application/json' },
      payload: '{not json',
    });

    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(response.json())).toMatchObject({
      status: 400,
      code: 'BAD_REQUEST',
      detail: 'The request body is not valid JSON.',
    });
  });

  it('returns fixed wording for a body over the size limit', async () => {
    app = await startApp({ databaseUp: true });

    const response = await app.inject({
      method: 'POST',
      url: '/api/health',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ filler: 'x'.repeat(1_048_577) }),
    });

    expect(response.statusCode).toBe(413);
    expect(response.json<{ detail: string; code: string }>()).toMatchObject({
      code: 'PAYLOAD_TOO_LARGE',
      detail: 'The request body is too large.',
    });
  });
});

describe('OpenAPI', () => {
  it('serves an OpenAPI 3.1 document at /api/openapi.json', async () => {
    app = await startApp({ databaseUp: true });

    const response = await app.inject({ method: 'GET', url: '/api/openapi.json' });
    const document = response.json<{ openapi: string; paths: Record<string, unknown> }>();

    expect(response.statusCode).toBe(200);
    expect(document.openapi).toBe('3.1.0');
    expect((document as { servers?: unknown }).servers).toEqual([{ url: '/api' }]);
    expect(Object.keys(document.paths)).toEqual(
      expect.arrayContaining(['/health', '/ready', '/openapi.json']),
    );
  });

  it('has a live route for every contract (the document cannot advertise a missing route)', async () => {
    app = await startApp({ databaseUp: true, auth: true });
    const fastify = app.getHttpAdapter().getInstance();

    for (const route of ALL_ROUTES) {
      const method = route.method.toUpperCase() as 'GET';
      // OpenAPI writes path parameters as {name}; Fastify registers them as :name.
      const url = `/${API_PREFIX}${route.path.replaceAll(/\{(\w+)\}/g, ':$1')}`;
      expect(fastify.hasRoute({ method, url }), `${method} ${url}`).toBe(true);
    }
  });

  it('serves Swagger UI at /api/docs outside production', async () => {
    app = await startApp({ databaseUp: true });

    const response = await app.inject({ method: 'GET', url: '/api/docs/' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
  });

  it('does not serve Swagger UI in production, but still serves the JSON document', async () => {
    app = await startApp({ databaseUp: true, nodeEnv: 'production' });

    const docs = await app.inject({ method: 'GET', url: '/api/docs/' });
    const json = await app.inject({ method: 'GET', url: '/api/openapi.json' });

    expect(docs.statusCode).toBe(404);
    expect(json.statusCode).toBe(200);
  });
});

describe('security headers', () => {
  it('sets the key headers on /api/health in production', async () => {
    app = await startApp({ databaseUp: true, nodeEnv: 'production' });

    const { headers } = await app.inject({ method: 'GET', url: '/api/health' });

    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['strict-transport-security']).toMatch(/max-age=\d+/);
    expect(headers['content-security-policy']).toContain("default-src 'none'");
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['x-powered-by']).toBeUndefined();
  });

  it('keeps the strict policy on API routes outside production, relaxing only /api/docs', async () => {
    app = await startApp({ databaseUp: true });

    const health = await app.inject({ method: 'GET', url: '/api/health' });
    const docs = await app.inject({ method: 'GET', url: '/api/docs/' });

    expect(health.headers['content-security-policy']).toContain("default-src 'none'");
    expect(docs.statusCode).toBe(200);
    expect(docs.headers['content-type']).toContain('text/html');
    expect(docs.headers['content-security-policy']).toContain("script-src 'self'");
    expect(docs.headers['content-security-policy']).not.toContain("default-src 'none'");
  });
});

describe('no CORS (threat model D-03: the web app and the API share one origin)', () => {
  const allowHeaders = (headers: Record<string, unknown>) =>
    Object.keys(headers).filter((name) => name.startsWith('access-control-allow-'));

  it('adds no Access-Control-Allow-* headers to a cross-origin request', async () => {
    app = await startApp({ databaseUp: true });

    const { headers } = await app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { origin: 'https://evil.example' },
    });

    expect(allowHeaders(headers)).toEqual([]);
  });

  it('answers a CORS preflight without Access-Control-Allow-* headers', async () => {
    app = await startApp({ databaseUp: true });

    const { headers } = await app.inject({
      method: 'OPTIONS',
      url: '/api/health',
      headers: {
        origin: 'https://evil.example',
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'authorization',
      },
    });

    expect(allowHeaders(headers)).toEqual([]);
  });
});

describe('trust proxy', () => {
  const ipSeenBy = async (options: { hops: number; forwardedFor?: string }) => {
    app = await startApp({ databaseUp: true, trustProxyHops: options.hops });
    const response = await app.inject({
      method: 'GET',
      url: '/__client-ip',
      remoteAddress: '10.0.0.9',
      headers:
        options.forwardedFor === undefined ? {} : { 'x-forwarded-for': options.forwardedFor },
    });
    return response.json<{ ip: string }>().ip;
  };

  it('ignores X-Forwarded-For when no proxy is trusted (0 hops)', async () => {
    await expect(ipSeenBy({ hops: 0, forwardedFor: '203.0.113.7' })).resolves.toBe('10.0.0.9');
  });

  it('uses the last forwarded hop behind one trusted proxy (1 hop), not a client-supplied first entry', async () => {
    await expect(ipSeenBy({ hops: 1, forwardedFor: '198.51.100.1, 203.0.113.7' })).resolves.toBe(
      '203.0.113.7',
    );
  });

  it('falls back to the socket address when no X-Forwarded-For is sent (1 hop)', async () => {
    await expect(ipSeenBy({ hops: 1 })).resolves.toBe('10.0.0.9');
  });

  it('puts the resolved client address into the logging context (two trusted hops)', async () => {
    app = await startApp({ databaseUp: true, trustProxyHops: 2 });

    const response = await app.inject({
      method: 'GET',
      url: '/__client-ctx',
      remoteAddress: '10.0.0.9',
      headers: { 'x-forwarded-for': '192.0.2.99, 198.51.100.7, 10.0.0.5' },
    });

    // Caddy (socket), then Render's load balancer (10.0.0.5), then the client: the entry
    // the load balancer appended is the real client, whatever a browser put before it.
    expect(response.json()).toEqual({ clientIp: '198.51.100.7' });
  });
});
