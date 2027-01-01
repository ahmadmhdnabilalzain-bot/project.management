import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { type AppConfig, loadConfig } from '../src/config/index.js';
import { ColumnEncryption } from '../src/platform/crypto/column-encryption.js';
import {
  CANARY_HOLDER,
  DrizzleKeyCanaryStore,
  KeyCanary,
} from '../src/platform/crypto/key-canary.js';
import { PersonDataKeys } from '../src/platform/crypto/person-data-keys.js';
import { Database } from '../src/platform/database/database.js';
import { throwawayEscrowKeyFile } from './support/escrow-key.js';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';
import { HOLDER_A, insertHolder } from './support/key-holder-fixture.js';
import { type OpenBaoFixture, startOpenBao } from './support/openbao.js';

/**
 * The API as it starts against a real store: it refuses a store that cannot open the
 * installation's data, and waits for one that is only sealed. The tests run in order.
 */

const PASSWORD = 'throwaway-test-only';
const TENANT = randomUUID();
const PERSON = randomUUID();
const MASTER = 'transit/keys/pm-person-data-kek';

let postgres: PostgresFixture;
let bao: OpenBaoFixture;

beforeAll(async () => {
  [postgres, bao] = await Promise.all([startPostgres(), startOpenBao()]);
  await postgres.adminPool.query(`alter role pm_app password '${PASSWORD}'`);
  await postgres.adminPool.query(`insert into tenants (id, name) values ($1, 'Startup')`, [TENANT]);
  await insertHolder(postgres.adminPool, TENANT, HOLDER_A);
  // As a real installation: the test database allows many tenants until told otherwise.
  await postgres.adminPool.query('update installation set multiple_tenants_allowed = false');
});

afterAll(async () => {
  await Promise.all([postgres.stop(), bao.stop()]);
});

/** As `installation-startup`: `production` cannot be loaded here, and the check follows the profile. */
const config = (): AppConfig => ({
  ...loadConfig({
    NODE_ENV: 'test',
    ATTACHMENT_SCANNER: 'clamav',
    // Nothing is scanned here: the scanner is only asked once a file is confirmed.
    CLAMAV_HOST: '127.0.0.1',
    DEPLOYMENT_PROFILE: 'local',
    TELEMETRY_MODE: 'off',
    LOG_LEVEL: 'silent',
    DATABASE_URL: Object.assign(new URL(postgres.urlFor('pm_app')), {
      password: PASSWORD,
    }).toString(),
    CRYPTO_KEY_PROVIDER: 'transit',
    CRYPTO_ESCROW_KEY_FILE: throwawayEscrowKeyFile(),
    KEY_STORE_URL: bao.url,
    KEY_STORE_CA_FILE: bao.caFile,
    DATA_KEY_STORE_TOKEN_FILE: bao.dataTokenFile,
  }),
  deploymentProfile: 'production',
});

const startAndStop = async (): Promise<void> => {
  await (await createApp(config())).close();
};

/** An API whose data token the store refuses, until `replaceToken` writes a good one. */
async function startWithRefusedToken() {
  const tokenFile = join(await mkdtemp(join(tmpdir(), 'pm-token-')), 'token');
  await writeFile(tokenFile, 'not-a-token-of-this-store');
  const base = config();
  if (base.keyStore === null) throw new Error('This test needs a key store.');
  const app = await createApp({
    ...base,
    keyStore: { ...base.keyStore, dataTokenFile: tokenFile },
  });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return {
    app,
    ready: () => app.inject({ method: 'GET', url: '/api/ready' }),
    // The file is read for each request, so a new token applies without a restart.
    replaceToken: async () => writeFile(tokenFile, await readFile(bao.dataTokenFile, 'utf8')),
  };
}

describe('the API and its keys at start-up', () => {
  it('starts before a canary is planted', async () => {
    await expect(startAndStop()).resolves.toBeUndefined();
  });

  it('writes an escrow copy with every person key, and starts once the canary opens', async () => {
    const app = await createApp(config());
    try {
      const database = app.get(Database);
      const canary = new KeyCanary(app.get(ColumnEncryption), new DrizzleKeyCanaryStore());
      await database.withScope({ tenantId: TENANT, partyOrgId: CANARY_HOLDER }, (tx) =>
        canary.plant(tx, TENANT),
      );
      await database.withScope({ tenantId: TENANT, partyOrgId: HOLDER_A }, (tx) =>
        app.get(PersonDataKeys).forSubject(tx, PERSON),
      );
    } finally {
      await app.close();
    }
    const { rows } = await postgres.adminPool.query<{ without: string }>(
      'select count(*) as without from person_data_key where escrow_wrapped_key is null',
    );
    expect(rows).toEqual([{ without: '0' }]);
    await expect(startAndStop()).resolves.toBeUndefined();
  });

  it('starts when the store refuses the token, and proves the keys once it is replaced', async () => {
    const { app, ready, replaceToken } = await startWithRefusedToken();
    try {
      expect((await ready()).statusCode).toBe(503);
      await replaceToken();
      expect((await ready()).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('refuses a store with other keys of the same names', async () => {
    await bao.admin('POST', `${MASTER}/config`, { deletion_allowed: true });
    await bao.admin('DELETE', MASTER);
    await bao.provision('/openbao/pm/provision.sh setup');

    await expect(startAndStop()).rejects.toMatchObject({
      code: 'KEY_CANARY_FAILED',
      message: expect.stringContaining('cannot open') as unknown,
    });
  });

  it('refuses that store when no canary is planted and a person key does not open', async () => {
    await postgres.adminPool.query('delete from key_canary');
    await postgres.adminPool.query('delete from person_data_key where subject_id <> $1', [PERSON]);

    await expect(startAndStop()).rejects.toMatchObject({ code: 'KEY_CANARY_FAILED' });
  });

  it('is not ready when the store it could not ask at start-up turns out wrong', async () => {
    const { app, ready, replaceToken } = await startWithRefusedToken();
    try {
      await replaceToken();
      const answer = await ready();
      expect(answer.statusCode).toBe(503);
      expect(answer.json()).toMatchObject({ checks: { keyStore: 'down' } });
    } finally {
      await app.close();
    }
  });

  it('starts while the store is sealed, which is not a wrong store, and is not ready', async () => {
    await bao.admin('PUT', 'sys/seal');
    const app = await createApp(config());
    try {
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      expect((await app.inject({ method: 'GET', url: '/api/ready' })).statusCode).toBe(503);
    } finally {
      await app.close();
    }
  });
});
