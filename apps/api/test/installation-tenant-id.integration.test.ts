import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';

/**
 * `installation_tenant_id()` answers only for an installation of one tenant: with none or with
 * several, the start-up proof must not pick one. The tests run in order.
 */

let postgres: MigratedPostgres;
let database: Database;
const first = randomUUID();

const answer = async (): Promise<string | null> => {
  const { rows } = await database.client.execute<{ id: string | null }>(
    sql`select public.installation_tenant_id() as id`,
  );
  return rows[0]?.id ?? null;
};
const addTenant = (id: string) =>
  postgres.adminPool.query(`insert into tenants (id, name) values ($1, 'T')`, [id]);

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  database = postgres.createAppDatabase(1);
});

afterAll(async () => {
  await postgres.stop();
});

describe('installation_tenant_id()', () => {
  it('answers nothing before there is a tenant', async () => {
    await expect(answer()).resolves.toBeNull();
  });

  it('answers the one tenant', async () => {
    await addTenant(first);
    await expect(answer()).resolves.toBe(first);
  });

  it('answers nothing once there are two', async () => {
    await addTenant(randomUUID());
    await expect(answer()).resolves.toBeNull();
  });
});
