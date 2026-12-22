import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TransitSessionKeyProvider } from '../src/modules/auth-session/adapters/transit-session-key-provider.js';
import { SessionKeyRepository } from '../src/modules/auth-session/repositories/session-key.repository.js';
import { DataKeyService } from '../src/modules/auth-session/services/data-key.service.js';
import { createKeyStore, type KeyStore } from '../src/platform/crypto/key-store/key-store.js';
import { keyHolders } from '../src/platform/crypto/key-holders.js';
import { DrizzlePersonDataKeyStore } from '../src/platform/crypto/person-data-key-store.js';
import { rewrapPersonKeys } from '../src/platform/crypto/rewrap-person-keys.js';
import { TransitKeyPort } from '../src/platform/crypto/transit-key-port.js';
import { Database } from '../src/platform/database/database.js';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';
import { HOLDER_A, insertHolder } from './support/key-holder-fixture.js';
import { type OpenBaoFixture, startOpenBao } from './support/openbao.js';
import { PersonKeyUpkeep } from '../src/platform/crypto/person-key-upkeep.js';

/** Rotation of both master keys against the real store and database, with an erasure in between. */

const TENANT = randomUUID();
const KEPT = randomUUID();
const ERASED = randomUUID();
const run = promisify(execFile);
/** A command as an operator runs it: its own process, configured by environment variables only. */
const command = (script: string, args: string[], extra: Record<string, string> = {}) =>
  run(process.execPath, ['--import', 'tsx', script, ...args], {
    env: {
      PATH: process.env['PATH'],
      DEPLOYMENT_PROFILE: 'local',
      DATABASE_URL: postgres.urlFor('pm_app'),
      ...extra,
    },
  });
const quiet = { info: () => undefined, debug: () => undefined };

let postgres: PostgresFixture;
let bao: OpenBaoFixture;
let database: Database;
let keyStore: KeyStore;

beforeAll(async () => {
  [postgres, bao] = await Promise.all([startPostgres(), startOpenBao()]);
  await postgres.adminPool.query(`insert into tenants (id, name) values ($1, 'Rotation')`, [
    TENANT,
  ]);
  await insertHolder(postgres.adminPool, TENANT, HOLDER_A);
  database = new Database(new pg.Pool({ connectionString: postgres.urlFor('pm_app') }), 5000);
  keyStore = createKeyStore({
    url: bao.url,
    caFile: bao.caFile,
    mount: 'transit',
    timeoutMs: 3000,
    sessionTokenFile: bao.sessionTokenFile,
    dataTokenFile: bao.dataTokenFile,
  });
});

afterAll(async () => {
  await database.onApplicationShutdown();
  await Promise.all([postgres.stop(), bao.stop()]);
});

const clientOf = (use: keyof KeyStore) => {
  const client = keyStore[use];
  if (client === null) throw new Error(`no ${use} client`);
  return client;
};

const auditActions = async (): Promise<string[]> => {
  const { rows } = await postgres.adminPool.query<{ action: string }>(
    'select action from audit_event where tenant_id = $1 order by seq',
    [TENANT],
  );
  return rows.map((row) => row.action);
};

describe('master key rotation', () => {
  it('re-wraps person keys, and an erased person stays erased', async () => {
    const client = clientOf('personData');
    const keys = new PersonKeyUpkeep(
      new TransitKeyPort(client),
      new DrizzlePersonDataKeyStore(),
      quiet,
    );
    const holders = keyHolders(database, TENANT);
    const inTenant = <Result>(run: Parameters<typeof database.withTenant<Result>>[1]) =>
      holders.run(HOLDER_A, run);
    const before = await inTenant((tx) => keys.forSubject(tx, KEPT));
    await inTenant((tx) => keys.forSubject(tx, ERASED));
    await inTenant((tx) => keys.destroy(tx, ERASED));

    await bao.admin('POST', 'transit/keys/pm-person-data-kek/rotate');
    const latest = await client.checkMasterKey();

    await expect(rewrapPersonKeys(holders, keys, latest)).resolves.toBe(1);
    await expect(rewrapPersonKeys(holders, keys, latest)).resolves.toBe(0);
    const after = await inTenant((tx) => keys.forSubject(tx, KEPT));
    expect(after.keyMaterial).toEqual(before.keyMaterial);
    await expect(inTenant((tx) => keys.forSubject(tx, ERASED))).rejects.toMatchObject({
      reason: 'DATA_KEY_DESTROYED',
    });
    const { rows } = await postgres.adminPool.query(
      `select subject_id, wrapping_key_id from person_data_key where tenant_id = $1`,
      [TENANT],
    );
    expect(rows).toEqual(
      expect.arrayContaining([
        { subject_id: KEPT, wrapping_key_id: `transit:pm-person-data-kek:v${String(latest)}` },
        { subject_id: ERASED, wrapping_key_id: null },
      ]),
    );
  });

  it('runs both rotation commands as an operator does', async () => {
    const rewrap = await command('src/platform/crypto/cli/rewrap-keys.ts', [TENANT], {
      CRYPTO_KEY_PROVIDER: 'transit',
      KEY_STORE_URL: bao.url,
      KEY_STORE_CA_FILE: bao.caFile,
      DATA_KEY_STORE_TOKEN_FILE: bao.dataTokenFile,
    });
    expect(rewrap.stdout).toContain('Person data keys are on the latest version');

    const rotate = await command('src/modules/auth-session/cli/rotate-session-key.ts', [TENANT]);
    expect(rotate.stdout).toContain('Session data key retired');
    await expect(auditActions()).resolves.toEqual(
      expect.arrayContaining([
        'keys.person_data_rewrap_started',
        'keys.person_data_rewrap_finished',
        'keys.session_key_rotated',
      ]),
    );
  });

  it('retires no session key when the audit event cannot be written', async () => {
    const repository = new SessionKeyRepository(database.client);
    await new DataKeyService(
      repository,
      new TransitSessionKeyProvider(clientOf('sessions')),
    ).activeKey();
    const activeKeys = async (): Promise<number> => {
      const { rows } = await postgres.adminPool.query<{ count: string }>(
        'select count(*) from session_key where retired_at is null',
      );
      return Number(rows[0]?.count);
    };
    const before = await activeKeys();
    await postgres.adminPool.query('revoke insert on audit_event from pm_app');
    try {
      await expect(
        command('src/modules/auth-session/cli/rotate-session-key.ts', [TENANT]),
      ).rejects.toMatchObject({ code: 2 });
    } finally {
      await postgres.adminPool.query('grant insert on audit_event to pm_app');
    }
    await expect(activeKeys()).resolves.toBe(before);
  });

  it('starts a new session data key and keeps the old one readable', async () => {
    const repository = new SessionKeyRepository(database.client);
    const provider = new TransitSessionKeyProvider(clientOf('sessions'));
    const first = await new DataKeyService(repository, provider).activeKey();

    await bao.admin('POST', 'transit/keys/pm-session-kek/rotate');
    await expect(repository.retireActive()).resolves.toBe(1);

    // A restarted process: nothing cached.
    const restarted = new DataKeyService(repository, provider);
    const second = await restarted.activeKey();
    expect(second.kid).not.toBe(first.kid);
    expect((await repository.findByKid(second.kid))?.wrappedDek.toString()).toMatch(/^vault:v2:/);
    await expect(restarted.keyFor(first.kid)).resolves.toEqual(first.key);
  });
});
