import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { loadConfig } from '../src/config/index.js';
import {
  type PostgresFixture,
  type ValkeyFixture,
  startPostgres,
  startValkey,
} from './support/infrastructure.js';
import { installationDriver } from './support/installation.js';
import { type OpenBaoFixture, startOpenBao } from './support/openbao.js';

/**
 * The API starts in the production profile, with every production check in force, using the key
 * store for session keys and person data keys (what a client installation needs).
 */

/**
 * Production does not start without a real malware scanner (RULINGS §15), and none is built yet, so
 * this one factory is replaced. Slice P-SCAN removes the replacement and configures ClamAV instead.
 * The refusal itself is tested in `attachments.module.test.ts`.
 */
vi.mock('../src/modules/attachments/scan/create-virus-scanner.js', async () => {
  const { ScriptedScanner } = await import('./support/attachments-fixtures.js');
  return { createVirusScanner: () => new ScriptedScanner() };
});

/** Test-only, replacing the development password that production refuses. */
const DB_PASSWORD = 'throwaway-test-only';

let postgres: PostgresFixture;
let valkey: ValkeyFixture;
let bao: OpenBaoFixture;

beforeAll(async () => {
  [postgres, valkey, bao] = await Promise.all([startPostgres(), startValkey(), startOpenBao()]);
  await postgres.adminPool.query(`alter role pm_app password '${DB_PASSWORD}'`);
  // The harness lets its databases take many tenants; a client installation does not (L-059).
  await installationDriver(() => postgres.adminPool).reset();
});

afterAll(async () => {
  await Promise.all([postgres.stop(), valkey.stop(), bao.stop()]);
});

const productionEnvironment = (): Record<string, string> => {
  const database = new URL(postgres.urlFor('pm_app'));
  database.password = DB_PASSWORD;
  return {
    NODE_ENV: 'production',
    DEPLOYMENT_PROFILE: 'production',
    TELEMETRY_MODE: 'off',
    LOG_LEVEL: 'silent',
    DATABASE_URL: database.toString(),
    S3_REGION: 'auto',
    S3_BUCKET: 'pm-files',
    S3_ACCESS_KEY_ID: 'test-key-id',
    S3_SECRET_ACCESS_KEY: 'test-secret-value',
    S3_UPLOAD_ACCESS_KEY_ID: 'upload-key-id',
    S3_UPLOAD_SECRET_ACCESS_KEY: 'upload-secret-value',
    PUBLIC_ORIGIN: 'https://app.example.test',
    OIDC_ISSUER_URL: 'https://idp.example.test/realms/pm',
    OIDC_CLIENT_ID: 'pm-web',
    OIDC_CLIENT_SECRET: 'boot-test-only-value',
    SESSION_VALKEY_URL: valkey.url,
    AUTH_IP_PEPPER: 'boot-test-pepper-of-sixteen-chars',
    SESSION_KEY_PROVIDER: 'managed',
    CRYPTO_KEY_PROVIDER: 'transit',
    KEY_STORE_URL: bao.url,
    KEY_STORE_CA_FILE: bao.caFile,
    SESSION_KEY_STORE_TOKEN_FILE: bao.sessionTokenFile,
    DATA_KEY_STORE_TOKEN_FILE: bao.dataTokenFile,
  };
};

describe('booting in the production profile', () => {
  it('stops on a token file that is not there', async () => {
    const environment = { ...productionEnvironment(), DATA_KEY_STORE_TOKEN_FILE: '/no/such/file' };

    const boot = createApp(loadConfig(environment)).then((app) => app.init());

    await expect(boot).rejects.toMatchObject({ reason: 'KEY_STORE_DENIED' });
  });

  it('starts, and is ready only while the key store answers', async () => {
    const app = await createApp(loadConfig(productionEnvironment()));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const ready = () => app.inject({ method: 'GET', url: '/api/ready' });
    try {
      const before = await ready();
      expect(before.json()).toEqual({
        status: 'ready',
        checks: { database: 'up', keyStore: 'up', installation: 'up' },
      });

      await bao.admin('PUT', 'sys/seal');

      const sealed = await ready();
      expect(sealed.statusCode).toBe(503);
      expect(sealed.json()).toEqual({
        status: 'not_ready',
        checks: { database: 'up', keyStore: 'down', installation: 'up' },
      });
    } finally {
      await app.close();
    }
  });
});
