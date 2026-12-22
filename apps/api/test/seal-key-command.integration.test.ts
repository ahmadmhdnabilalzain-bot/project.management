import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';

/** `keys:rotate-seal` as an operator runs it: its own process, set by environment variables only. */
const TENANT = randomUUID();
const ROOT_KEY = randomBytes(32).toString('base64');
const run = promisify(execFile);

let postgres: PostgresFixture;

const command = (...args: string[]) =>
  run(
    process.execPath,
    ['--import', 'tsx', 'src/modules/signatures/cli/rotate-seal-key.ts', ...args],
    {
      env: {
        PATH: process.env['PATH'],
        DEPLOYMENT_PROFILE: 'local',
        DATABASE_URL: postgres.urlFor('pm_app'),
        CRYPTO_KEY_PROVIDER: 'development',
        CRYPTO_DEV_ROOT_KEY: ROOT_KEY,
      },
    },
  ).then(
    ({ stdout }) => ({ code: 0, stdout }),
    (error: unknown) => error as { code: number; stdout: string },
  );
const statuses = async () =>
  (
    await postgres.adminPool.query<{ status: string }>(
      'select status from signature_key where tenant_id = $1 order by epoch',
      [TENANT],
    )
  ).rows.map((row) => row.status);

beforeAll(async () => {
  postgres = await startPostgres();
  await postgres.adminPool.query(`insert into tenants (id, name) values ($1, 'Seals')`, [TENANT]);
});

afterAll(async () => {
  await postgres.stop();
});

describe('keys:rotate-seal', () => {
  it('rotates now with --now, only what is due without it, and marks a key', async () => {
    expect((await command(TENANT)).stdout).toContain('No rotation was due');
    expect(await statuses()).toEqual([]);

    expect((await command(TENANT, '--now')).code).toBe(0);
    expect(await statuses()).toEqual(['active']);
    expect((await command(TENANT, '--now')).code).toBe(0);
    expect(await statuses()).toEqual(['retired', 'active']);
    expect((await command(TENANT)).stdout).toContain('No rotation was due');
    expect(await statuses()).toEqual(['retired', 'active']);

    const marked = await command(
      TENANT,
      '--compromised',
      `seal.${TENANT}.2`,
      '2026-01-01T00:00:00Z',
    );
    expect(marked.stdout).toContain(`seal.${TENANT}.3`);
    expect(await statuses()).toEqual(['retired', 'compromised', 'active']);
  });

  it('says what it refused, and exits with an error', async () => {
    for (const args of [[randomUUID()], [randomUUID(), '--now']]) {
      const refused = await command(...args);
      expect(refused.code).toBe(2);
      expect(refused.stdout).toContain('No tenant with this id');
    }
  });
});
