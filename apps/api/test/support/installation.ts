import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { splitStatements } from '../../src/platform/database/migrations/drafts.js';
import { allowMultipleTenants } from './apply-migrations.js';

/** The `installation` setting and the tenants rows, driven as the database owner (L-059). */
export const REFUSED = 'installation_single_tenant';
const INSERT = 'insert into tenants (name) values ($1)';

export function installationDriver(owner: () => pg.Pool) {
  const forbidMultipleTenants = async (): Promise<void> => {
    await owner().query('update installation set multiple_tenants_allowed = false');
  };
  const addTenant = (name: string, client: pg.Pool | pg.PoolClient = owner()) =>
    client.query(INSERT, [name]);
  return {
    addTenant,
    /** Runs `work` on one client inside a transaction that is always rolled back. */
    rolledBack: async <T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> => {
      const client = await owner().connect();
      try {
        await client.query('begin');
        return await work(client);
      } finally {
        await client.query('rollback');
        client.release();
      }
    },
    /** The state a fresh production installation is in. */
    reset: async (): Promise<void> => {
      await owner().query('delete from tenants');
      await forbidMultipleTenants();
    },
    /** Two tenants in a database that no longer says it takes a second one. */
    addTwoTenants: async (): Promise<void> => {
      await allowMultipleTenants(owner());
      await addTenant('A');
      await addTenant('B');
      await forbidMultipleTenants();
    },
    /**
     * The only way past the database: someone with the owner's rights turns the setting on and
     * adds a tenant. Both commit together, so that a recheck sees two tenants and never the
     * moment between, which it would report as a different refusal.
     */
    forceSecondTenant: async (): Promise<void> => {
      const client = await owner().connect();
      try {
        await client.query('begin');
        await allowMultipleTenants(client);
        await addTenant('B', client);
        await client.query('commit');
      } finally {
        // A failed transaction is rolled back; after a commit this does nothing.
        await client.query('rollback');
        client.release();
      }
    },
    tenantCount: async (): Promise<number> => {
      const { rows } = await owner().query<{ n: number }>('select count(*)::int as n from tenants');
      return rows[0]?.n ?? -1;
    },
  };
}

const DRIZZLE_DIR = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** The statements of the migration that added the guard, whether it is still a draft or numbered. */
export function installationMigration(): string[] {
  const sql = [DRIZZLE_DIR, join(DRIZZLE_DIR, 'drafts')]
    .flatMap((directory) =>
      readdirSync(directory)
        .filter((file) => file.endsWith('.sql'))
        .map((file) => readFileSync(join(directory, file), 'utf8')),
    )
    .find((text) => text.includes('CREATE TABLE "installation"'));
  if (sql === undefined) throw new Error('the installation migration was not found');
  return splitStatements(sql);
}
