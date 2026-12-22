import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type pg from 'pg';
import { readDrafts, type Draft } from '../../src/platform/database/migrations/drafts.js';

const DRIZZLE_DIR = fileURLToPath(new URL('../../drizzle', import.meta.url));

export interface ApplyMigrationsOptions {
  /** The drizzle output folder. Defaults to `apps/api/drizzle`; tests of the lane itself override it. */
  readonly drizzleDir?: string;
  /**
   * Whether the database takes a second tenant (L-059). On by default for the real schema, whose
   * fixtures need two to prove isolation; the installation tests turn it off.
   */
  readonly allowMultipleTenants?: boolean;
}

/** Runs one draft in a single transaction; a failure names the draft and rolls it back. */
async function applyDraft(pool: pg.Pool, draft: Draft): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const statement of draft.statements) {
      if (statement.trim() !== '') await client.query(statement);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw new Error(`draft migration ${draft.sliceId} failed (${draft.path})`, { cause: error });
  } finally {
    client.release();
  }
}

/**
 * The one way test harnesses build the schema: every numbered migration through drizzle's
 * migrator, exactly as a deployment does, then every draft (`drizzle/drafts/<slice-id>.sql`)
 * in slice-id order. Drafts are test-only: they are not recorded in the migrations table, and
 * `drafts/` is empty on `main`, so a deployment never sees one. `pool` must connect as the
 * schema owner (`pm_migrator`).
 */
export async function applyAllMigrations(
  pool: pg.Pool,
  options: ApplyMigrationsOptions = {},
): Promise<void> {
  const drizzleDir = options.drizzleDir ?? DRIZZLE_DIR;
  await migrate(drizzle(pool), { migrationsFolder: drizzleDir });
  for (const draft of readDrafts(join(drizzleDir, 'drafts'))) {
    await applyDraft(pool, draft);
  }
  if (options.allowMultipleTenants ?? options.drizzleDir === undefined) {
    await allowMultipleTenants(pool);
  }
}

/** What a local or demo operator does by hand. `pool` must connect as the schema owner. */
export async function allowMultipleTenants(pool: pg.Pool | pg.PoolClient): Promise<void> {
  await pool.query('update installation set multiple_tenants_allowed = true');
}
