import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createKeyStore } from '../src/platform/crypto/key-store/key-store.js';
import { DrizzlePersonDataKeyStore } from '../src/platform/crypto/person-data-key-store.js';
import { PersonDataKeys } from '../src/platform/crypto/person-data-keys.js';
import { TransitKeyPort } from '../src/platform/crypto/transit-key-port.js';
import { Database } from '../src/platform/database/database.js';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';
import { HOLDER_A, insertHolder } from './support/key-holder-fixture.js';
import { type OpenBaoFixture, startOpenBao } from './support/openbao.js';

/**
 * The drill of ADR-0019 D5.2, with the commands an operator runs, in their own processes: a key
 * ceremony, an installation that predates it, then the loss of the master key and the way back.
 */

const TENANT = randomUUID();
const PERSON = randomUUID();
const MASTER = 'transit/keys/pm-person-data-kek';
const run = promisify(execFile);
const quiet = { info: () => undefined, debug: () => undefined };

let postgres: PostgresFixture;
let bao: OpenBaoFixture;
let database: Database;
let directory: string;

beforeAll(async () => {
  [postgres, bao] = await Promise.all([startPostgres(), startOpenBao()]);
  await postgres.adminPool.query(`insert into tenants (id, name) values ($1, 'Escrow')`, [TENANT]);
  await insertHolder(postgres.adminPool, TENANT, HOLDER_A);
  database = new Database(new pg.Pool({ connectionString: postgres.urlFor('pm_app') }), 5000);
  directory = await mkdtemp(path.join(tmpdir(), 'pm-ceremony-'));
});

afterAll(async () => {
  await database.onApplicationShutdown();
  await Promise.all([postgres.stop(), bao.stop()]);
  await rm(directory, { recursive: true, force: true });
});

const environment = (): Record<string, string> => ({
  PATH: process.env['PATH'] ?? '',
  DEPLOYMENT_PROFILE: 'local',
  DATABASE_URL: postgres.urlFor('pm_app'),
  CRYPTO_KEY_PROVIDER: 'transit',
  CRYPTO_ESCROW_KEY_FILE: path.join(directory, 'escrow.key'),
  KEY_STORE_URL: bao.url,
  KEY_STORE_CA_FILE: bao.caFile,
  DATA_KEY_STORE_TOKEN_FILE: bao.dataTokenFile,
});

const script = (name: string) => `src/platform/crypto/cli/${name}.ts`;
const command = (name: string, args: string[]) =>
  run(process.execPath, ['--import', 'tsx', script(name), ...args], { env: environment() });

/** The recovery takes the shares on standard input. */
function recover(
  shares: string,
  options: readonly string[],
): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolve, reject) => {
    const args = ['--import', 'tsx', script('escrow-recover'), TENANT, ...options];
    const child = spawn(process.execPath, args, {
      env: environment(),
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    let stdout = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout });
    });
    child.stdin.end(shares);
  });
}

/** No wrapped key, stored or escrowed, appears in what a command printed. */
async function expectNoKeyBytes(output: string): Promise<void> {
  const { rows } = await postgres.adminPool.query<{ wrapped: Buffer; escrow: Buffer }>(
    'select wrapped_key as wrapped, escrow_wrapped_key as escrow from person_data_key',
  );
  expect(rows.length).toBeGreaterThan(0);
  for (const value of rows.flatMap((row) => [row.wrapped, row.escrow])) {
    for (const encoding of ['utf8', 'hex', 'base64'] as const) {
      expect(output).not.toContain(value.toString(encoding).slice(0, 40));
    }
  }
}

async function expectRefusal(refused: Promise<unknown>, reason: string): Promise<void> {
  const failure = (await refused.then(
    () => ({ code: 0, stdout: '' }),
    (error: unknown) => error,
  )) as { code: number; stdout: string };
  expect(failure.code).toBe(2);
  expect(failure.stdout).toContain(`"errorReason":"${reason}"`);
  expect(failure.stdout).not.toContain('not-a-token-value');
  await expectNoKeyBytes(failure.stdout);
}

const share = (index: number) =>
  readFile(path.join(directory, `escrow-share-${String(index)}.txt`), 'utf8');

/** As a freshly started API would read it: nothing cached. */
const personKey = () => {
  const store = createKeyStore({
    url: bao.url,
    caFile: bao.caFile,
    mount: 'transit',
    timeoutMs: 3000,
    sessionTokenFile: null,
    dataTokenFile: bao.dataTokenFile,
  });
  if (store.personData === null) throw new Error('no person data client');
  const keys = new PersonDataKeys(
    new TransitKeyPort(store.personData),
    new DrizzlePersonDataKeyStore(),
    quiet,
  );
  return database.withScope({ tenantId: TENANT, partyOrgId: HOLDER_A }, (tx) =>
    keys.forSubject(tx, PERSON),
  );
};

describe('escrow and canary', () => {
  // Containers, four node processes and RSA-4096 work: about 16 s alone, more on a loaded runner.
  it('brings person data keys back after the master key is lost', { timeout: 90_000 }, async () => {
    // A key from before the ceremony: it has no escrow copy yet.
    const before = await personKey();

    await run(process.execPath, ['--import', 'tsx', script('escrow-ceremony'), directory], {
      env: { PATH: process.env['PATH'] },
    });
    await expect(command('key-canary', ['check', TENANT])).rejects.toMatchObject({ code: 2 });
    await command('key-canary', ['plant', TENANT]);
    await command('rewrap-keys', [TENANT]);
    await command('key-canary', ['check', TENANT]);

    // The master key is gone, and a new store holds a new one under the same name.
    await bao.admin('POST', `${MASTER}/config`, { deletion_allowed: true });
    await bao.admin('DELETE', MASTER);
    await bao.provision('/openbao/pm/provision.sh setup');
    await expect(command('key-canary', ['check', TENANT])).rejects.toMatchObject({ code: 2 });

    const status = (await bao.admin('GET', 'sys/seal-status')) as { cluster_id: string };
    const into = ['--into-store', status.cluster_id];
    const tooFew = await recover(`${await share(1)}${await share(2)}`, into);
    expect(tooFew.code).toBe(2);

    const done = await recover(`${await share(5)}${await share(2)}${await share(3)}`, into);
    expect(done.code).toBe(0);
    await command('key-canary', ['check', TENANT]);
    await expect(personKey()).resolves.toEqual(before);

    const { rows } = await postgres.adminPool.query<{ action: string }>(
      'select action from audit_event where tenant_id = $1 order by seq',
      [TENANT],
    );
    expect(rows.map((row) => row.action)).toEqual([
      'keys.canary_planted',
      'keys.person_data_rewrap_started',
      'keys.person_data_rewrap_finished',
      // The run with too few shares never got as far as the database.
      'keys.escrow_recovery_started',
      'keys.escrow_recovery_finished',
    ]);

    // A refusal says why, and says nothing else.
    const badToken = path.join(directory, 'bad-token');
    await writeFile(badToken, 'not-a-token-value');
    for (const [name, args] of [
      ['key-canary', ['check', TENANT]],
      ['rewrap-keys', [TENANT]],
    ] as const) {
      const options = { env: { ...environment(), DATA_KEY_STORE_TOKEN_FILE: badToken } };
      const refused = run(process.execPath, ['--import', 'tsx', script(name), ...args], options);
      await expectRefusal(refused, 'KEY_STORE_DENIED');
    }

    // What an operator may type afterwards, against a store that now works.
    const again = await recover(`${await share(1)}${await share(2)}${await share(3)}`, into);
    expect(again.code).toBe(2);
    expect(again.stdout).toContain('"errorReason":"RECOVERY_NOT_NEEDED"');
    await expectNoKeyBytes(again.stdout);
    const unnamed = await recover(`${await share(1)}${await share(2)}${await share(3)}`, []);
    expect(unnamed.stdout).toContain('"errorReason":"RECOVERY_NOT_NEEDED"');
    const { rows: keys } = await postgres.adminPool.query<{ key_id: string }>(
      'select key_id from person_data_key where subject_id = $1',
      [PERSON],
    );
    const keyId = keys[0]?.key_id ?? '';
    await expectRefusal(command('mark-key-lost', [TENANT, keyId, 'not really']), 'KEY_OPENS');
    await expectRefusal(command('unmark-key-lost', [TENANT, keyId]), 'DATA_KEY_NOT_FOUND');
  });
});
