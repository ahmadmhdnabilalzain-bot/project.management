import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readJournal } from '../src/platform/database/migrations/migration-journal.js';
import { applyAllMigrations } from './support/apply-migrations.js';
import { perDatabaseStatements } from './support/postgres-init-scripts.js';
import { startPostgres, type PostgresFixture } from './support/infrastructure.js';

/**
 * The draft lane against a real Postgres: numbered migrations first, then every draft in
 * slice-id order, each draft in its own transaction. Each case gets its own database and its
 * own copy of the migration folder, so the real `drizzle/drafts/` is never touched.
 */
const REAL_DRIZZLE_DIR = fileURLToPath(new URL('../drizzle', import.meta.url));

describe('draft migrations (apply lane)', () => {
  let postgres: PostgresFixture;
  let scratch: string;
  let counter = 0;

  beforeAll(async () => {
    postgres = await startPostgres();
    scratch = mkdtempSync(join(tmpdir(), 'migration-lane-'));
  });
  afterAll(async () => {
    rmSync(scratch, { recursive: true, force: true });
    await postgres.stop();
  });

  /** A fresh database owned by pm_migrator and a copy of the migration folder holding `drafts`. */
  async function freshLane(
    drafts: Record<string, string>,
  ): Promise<{ pool: pg.Pool; drizzleDir: string; close: () => Promise<void> }> {
    counter += 1;
    const database = `lane_${String(counter)}`;
    await postgres.adminPool.query(`CREATE DATABASE ${database} OWNER pm_migrator`);
    const base = new URL(postgres.urlFor('pm_migrator'));
    base.pathname = `/${database}`;
    const pool = new pg.Pool({ connectionString: base.toString(), max: 2 });
    // pm_migrator owns the database and is a member of the area roles, so it can set this up.
    await pool.query(perDatabaseStatements().join('\n'));
    const drizzleDir = join(scratch, `drizzle_${String(counter)}`);
    cpSync(REAL_DRIZZLE_DIR, drizzleDir, { recursive: true });
    cpSync(join(REAL_DRIZZLE_DIR, 'drafts'), join(drizzleDir, 'drafts'), { recursive: true });
    for (const [sliceId, sql] of Object.entries(drafts)) {
      writeFileSync(join(drizzleDir, 'drafts', `${sliceId}.sql`), sql);
    }
    return { pool, drizzleDir, close: () => pool.end() };
  }

  it('applies the numbered migrations, then the drafts in slice-id order (digits as numbers)', async () => {
    const lane = await freshLane({
      // M02-10 uses the table M02-4a creates: it only works if 4a runs first. A plain string
      // sort would put M02-10 before M02-4a and fail.
      'M02-10': "INSERT INTO lane_probe (note) VALUES ('second');",
      'M02-4a':
        "CREATE TABLE lane_probe (note text);\n--> statement-breakpoint\nINSERT INTO lane_probe (note) VALUES ('first');",
    });
    try {
      await applyAllMigrations(lane.pool, { drizzleDir: lane.drizzleDir });
      const { rows } = await lane.pool.query<{ note: string }>('SELECT note FROM lane_probe');
      expect(rows.map((row) => row.note)).toEqual(['first', 'second']);
      // A numbered migration is in place too, so the drafts ran on top of it.
      const tenants = await lane.pool.query("SELECT to_regclass('public.tenants') AS name");
      expect(tenants.rows[0]).toEqual({ name: 'tenants' });
    } finally {
      await lane.close();
    }
  });

  it('does not record drafts in the migrations table, so a deployment never sees them', async () => {
    const lane = await freshLane({ 'P-LANEPROBE': 'CREATE TABLE lane_unrecorded (id int);' });
    try {
      await applyAllMigrations(lane.pool, { drizzleDir: lane.drizzleDir });
      const { rows } = await lane.pool.query<{ count: string }>(
        'SELECT count(*) AS count FROM drizzle.__drizzle_migrations',
      );
      expect(Number(rows[0]?.count)).toBe(readJournal(lane.drizzleDir).entries.length);
    } finally {
      await lane.close();
    }
  });

  it('names a failing draft and rolls back that draft only', async () => {
    const lane = await freshLane({
      'M02-1': 'CREATE TABLE lane_kept (id int);',
      'M02-2':
        'CREATE TABLE lane_rolled_back (id int);\n--> statement-breakpoint\nSELECT * FROM no_such_table;',
    });
    try {
      await expect(applyAllMigrations(lane.pool, { drizzleDir: lane.drizzleDir })).rejects.toThrow(
        /draft migration M02-2 failed/,
      );
      const { rows } = await lane.pool.query<{ kept: string | null; rolled: string | null }>(
        "SELECT to_regclass('public.lane_kept') AS kept, to_regclass('public.lane_rolled_back') AS rolled",
      );
      expect(rows[0]).toEqual({ kept: 'lane_kept', rolled: null });
    } finally {
      await lane.close();
    }
  });

  it('rejects a misnamed file in drafts/ instead of applying it in an arbitrary order', async () => {
    const lane = await freshLane({ 'not-a-slice-id': 'SELECT 1;' });
    try {
      await expect(applyAllMigrations(lane.pool, { drizzleDir: lane.drizzleDir })).rejects.toThrow(
        /is not a draft/,
      );
    } finally {
      await lane.close();
    }
  });
});
