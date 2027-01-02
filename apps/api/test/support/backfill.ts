/**
 * Runs the data step of one slice's migration on a database that already holds rows: everything
 * before the slice, then the caller's rows, then the slice in one transaction, as the migrator does.
 * Works while the slice is a draft and after it got its number.
 */
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { applyAllMigrations } from './apply-migrations.js';
import { startPostgres } from './infrastructure.js';

const DRIZZLE_DIR = fileURLToPath(new URL('../../drizzle', import.meta.url));

const fileOf = (slice: string): RegExp =>
  new RegExp(`(^|_)${slice.toLowerCase().replace('-', '_')}\\.sql$|^${slice}\\.sql$`, 'i');

const filesOf = (dir: string, slice: string): string[] =>
  readdirSync(dir)
    .filter((name) => fileOf(slice).test(name))
    .map((name) => join(dir, name));

/** The slice's statements, as a draft or under the number it got at the merge. */
function statementsOf(files: readonly string[]): string[] {
  return files.flatMap((file) =>
    readFileSync(file, 'utf8')
      .split('--> statement-breakpoint')
      .filter((statement) => statement.trim() !== ''),
  );
}

/** Every numbered migration before this slice, and no draft. */
function withoutSlice(scratch: string, slice: string): string {
  const drizzleDir = join(scratch, 'drizzle');
  cpSync(DRIZZLE_DIR, drizzleDir, { recursive: true });
  rmSync(join(drizzleDir, 'drafts'), { recursive: true, force: true });
  const journalPath = join(drizzleDir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
    entries: { idx: number; tag: string }[];
  };
  const own = journal.entries.find((entry) => fileOf(slice).test(`${entry.tag}.sql`));
  journal.entries = journal.entries.filter((entry) => !own || entry.idx < own.idx);
  writeFileSync(journalPath, JSON.stringify(journal));
  return drizzleDir;
}

export interface BackfillDatabase {
  /** For seeding and reading, past row security. */
  readonly admin: pg.Pool;
  /** Applies the slice itself. */
  migrate(): Promise<void>;
  stop(): Promise<void>;
}

/** `needs`: the slices this one applies after, run here while they are still drafts. */
export async function startBackfillDatabase(
  slice: string,
  needs: readonly string[] = [],
): Promise<BackfillDatabase> {
  const postgres = await startPostgres();
  const scratch = mkdtempSync(join(tmpdir(), 'backfill-'));
  await postgres.adminPool.query('create database backfill owner pm_migrator');
  const urlOf = (base: string): string => {
    const url = new URL(base);
    url.pathname = '/backfill';
    return url.toString();
  };
  const owner = new pg.Pool({ connectionString: urlOf(postgres.urlFor('pm_migrator')), max: 2 });
  const admin = new pg.Pool({
    connectionString: urlOf(postgres.adminPool.options.connectionString ?? ''),
    max: 2,
  });
  /** One transaction: a deferred check, such as the originator grant, fires at the commit. */
  const apply = async (statements: readonly string[]) => {
    const client = await owner.connect();
    try {
      await client.query('begin');
      for (const statement of statements) await client.query(statement);
      await client.query('commit');
    } finally {
      client.release();
    }
  };
  await applyAllMigrations(owner, { drizzleDir: withoutSlice(scratch, slice) });
  for (const needed of needs) {
    await apply(statementsOf(filesOf(join(DRIZZLE_DIR, 'drafts'), needed)));
  }
  return {
    admin,
    migrate: async () => {
      const files = [join(DRIZZLE_DIR, 'drafts'), DRIZZLE_DIR].flatMap((dir) =>
        filesOf(dir, slice),
      );
      if (files.length === 0) throw new Error(`${slice} has no migration file.`);
      await apply(statementsOf(files));
    },
    stop: async () => {
      await owner.end();
      await admin.end();
      rmSync(scratch, { recursive: true, force: true });
      await postgres.stop();
    },
  };
}
