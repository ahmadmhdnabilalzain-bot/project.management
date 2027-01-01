/** The whole application over `inject`, with a stub database: no network and no container. */
import { KEY_PORT } from '../../src/platform/crypto/crypto.tokens.js';
import { Test } from '@nestjs/testing';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Principal } from '@pm/policy';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../../src/bootstrap/configure-http-app.js';
import { KEY_STORE } from '../../src/platform/crypto/key-store/key-store.js';
import { loadConfig } from '../../src/config/index.js';
import { getRequestContext } from '../../src/platform/context/request-context.js';
import { InMemorySessionStore } from '../../src/modules/auth-session/adapters/in-memory-session-store.js';
import { SESSION_KEY_PROVIDER } from '../../src/modules/auth-session/ports/session-key-provider.port.js';
import { SESSION_STORE } from '../../src/modules/auth-session/ports/session-store.port.js';
import type { PrincipalRequest } from '../../src/platform/authz/request-principal.js';
import { Database } from '../../src/platform/database/database.js';
import { InstallationMonitor } from '../../src/platform/installation/index.js';
import { VirusScanner } from '../../src/modules/attachments/scan/virus-scanner.js';
import { ScriptedScanner } from './attachments-fixtures.js';
import { throwawayEscrowKeyFile } from './escrow-key.js';
import { TEST_SCANNER } from './scanner-environment.js';
import { TEST_INSTALLATION } from './installation-identity.js';

const baseEnvironment = {
  DATABASE_URL: 'postgres://pm_app:pw-fixture@localhost:5432/pm?sslmode=verify-full',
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
  SESSION_VALKEY_URL: 'rediss://unused:6379',
  SESSION_LOCAL_KEK: Buffer.alloc(32, 7).toString('base64'),
  AUTH_IP_PEPPER: 'app-test-pepper-of-sixteen-chars',
};

const escrowKeyFile = throwawayEscrowKeyFile();

export async function startApp(options: {
  databaseUp: boolean;
  nodeEnv?: 'production' | 'test';
  trustProxyHops?: number;
  auth?: boolean;
  /** Set on every request, as the auth-session module will once a caller has signed in. */
  principal?: Principal;
  /** The acting company of that principal, as the session source gives it to a company route. */
  company?: PrincipalRequest['company'];
  /** Extra variables, laid over the base environment. */
  environment?: Readonly<Record<string, string>>;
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
          CRYPTO_ESCROW_KEY_FILE: escrowKeyFile,
          DATA_KEY_STORE_TOKEN_FILE: '/unused-data',
          ...TEST_SCANNER,
        }
      : {}),
    NODE_ENV: options.nodeEnv ?? 'test',
    // Production refuses to start without an explicit profile (see app-config.ts).
    ...(options.nodeEnv === 'production'
      ? { DEPLOYMENT_PROFILE: 'production', TELEMETRY_MODE: 'off', ...TEST_INSTALLATION }
      : {}),
    TRUST_PROXY_HOPS: String(options.trustProxyHops ?? 0),
    ...options.environment,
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
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request: PrincipalRequest, _reply, done) => {
      if (options.principal !== undefined) {
        request.principal = options.principal;
        if (options.company !== undefined) request.company = options.company;
      }
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}
