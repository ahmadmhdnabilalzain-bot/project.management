/** The whole application over `inject`, with a stub database: no network and no container. */
import { Test } from '@nestjs/testing';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Principal } from '@pm/policy';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../../src/bootstrap/configure-http-app.js';
import { loadConfig } from '../../src/config/index.js';
import type { PrincipalRequest } from '../../src/platform/authz/request-principal.js';
import { getRequestContext } from '../../src/platform/context/request-context.js';
import { Database } from '../../src/platform/database/database.js';
import { TEST_INSTALLATION } from './installation-identity.js';

const baseEnvironment = {
  DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
  LOG_LEVEL: 'silent',
  // Dummy values: storage is mandatory when NODE_ENV=production.
  S3_REGION: 'auto',
  S3_BUCKET: 'pm-files',
  S3_ACCESS_KEY_ID: 'test-key-id',
  S3_SECRET_ACCESS_KEY: 'test-secret-value',
  S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
  S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
};

export async function startApp(options: {
  databaseUp: boolean;
  nodeEnv?: 'production' | 'test';
  trustProxyHops?: number;
  /** Set on every request, as the auth-session module will once a caller has signed in. */
  principal?: Principal;
  /** Extra variables, laid over the base environment. */
  environment?: Readonly<Record<string, string>>;
}) {
  const config = loadConfig({
    ...baseEnvironment,
    NODE_ENV: options.nodeEnv ?? 'test',
    // Production refuses to start without an explicit profile (see app-config.ts).
    ...(options.nodeEnv === 'production'
      ? {
          DEPLOYMENT_PROFILE: 'production',
          TELEMETRY_MODE: 'off',
          ...TEST_INSTALLATION,
        }
      : {}),
    TRUST_PROXY_HOPS: String(options.trustProxyHops ?? 0),
    ...options.environment,
  });
  const databaseStub = {
    ping: () =>
      options.databaseUp ? Promise.resolve() : Promise.reject(new Error('connection refused')),
  };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue(databaseStub)
    .compile();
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
      }
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}
