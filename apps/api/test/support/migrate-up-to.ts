import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { applyAllMigrations } from './apply-migrations.js';
import type { PostgresFixture } from './infrastructure.js';
import { createPoolShutdownGuard } from './pool-shutdown.js';

const DRIZZLE_DIR = fileURLToPath(new URL('../../drizzle', import.meta.url));

export interface PartlyMigrated {
  /** Connects as the schema owner. */
  readonly owner: pg.Pool;
  /** Connects as the superuser, to write rows as an older release would have. */
  readonly admin: pg.Pool;
  /** Applies everything that is left: the later numbered migrations, then the drafts. */
  finish(): Promise<void>;
  close(): Promise<void>;
}

/** A new database at migration `lastIndex`, with no draft applied, for upgrade tests. */
export async function databaseUpTo(
  postgres: PostgresFixture,
  scratch: string,
  name: string,
  lastIndex: number,
): Promise<PartlyMigrated> {
  await postgres.adminPool.query(`create database ${name} owner pm_migrator`);
  const urlOf = (base: string): string => {
    const url = new URL(base);
    url.pathname = `/${name}`;
    return url.toString();
  };
  const shutdown = createPoolShutdownGuard();
  const owner = shutdown.watch(
    new pg.Pool({ connectionString: urlOf(postgres.urlFor('pm_migrator')), max: 2 }),
  );
  const admin = shutdown.watch(
    new pg.Pool({
      connectionString: urlOf(postgres.adminPool.options.connectionString ?? ''),
      max: 2,
    }),
  );
  const drizzleDir = join(scratch, name);
  cpSync(DRIZZLE_DIR, drizzleDir, { recursive: true });
  rmSync(join(drizzleDir, 'drafts'), { recursive: true, force: true });
  const journalPath = join(drizzleDir, 'meta', '_journal.json');
  const journal = readFileSync(journalPath, 'utf8');
  const parsed = JSON.parse(journal) as { entries: { idx: number }[] };
  parsed.entries = parsed.entries.filter((entry) => entry.idx <= lastIndex);
  writeFileSync(journalPath, JSON.stringify(parsed));
  await applyAllMigrations(owner, { drizzleDir });
  return {
    owner,
    admin,
    finish: () => applyAllMigrations(owner),
    close: async () => {
      shutdown.beginShutdown();
      await owner.end();
      await admin.end();
    },
  };
}
