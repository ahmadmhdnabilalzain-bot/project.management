import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import pg from 'pg';
import { readDrafts } from '../../src/platform/database/migrations/drafts.js';
import { applyAllMigrations } from './apply-migrations.js';
import { closablePool } from './close-pool.js';
import { createPoolShutdownGuard } from './pool-shutdown.js';
import { prepareTemplateDatabase } from './infrastructure.js';
import { POSTGRES_IMAGE } from './postgres-image.js';
import { POSTGRES_INIT_FILES } from './postgres-init-scripts.js';

/**
 * Runs the migrations one at a time against a real Postgres, so a test can stop
 * before migration N, insert rows the way they looked then, and apply N.
 */

const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));
const MIGRATOR = { user: 'pm_migrator', password: 'pm_migrator_dev' };
const POOL_MAX = 2;

export type Migration = ReturnType<typeof readMigrationFiles>[number];

export const migrations: readonly Migration[] = readMigrationFiles({
  migrationsFolder: MIGRATIONS_FOLDER,
});
const journal = JSON.parse(readFileSync(`${MIGRATIONS_FOLDER}/meta/_journal.json`, 'utf8')) as {
  entries: { tag: string }[];
};

/** The SQL of one slice's migration and where it sits relative to the numbered migrations. */
export interface MigrationUnit {
  /** Numbered migrations that must be applied before it. */
  readonly stopBefore: number;
  readonly statements: readonly string[];
}

/**
 * Finds a slice's migration whether it is still a draft (`drafts/<slice-id>.sql`, applied after
 * every numbered migration) or was renumbered at merge (`NNNN_<slice-id in snake case>.sql`, the
 * default name of `scripts/renumber_migrations`). So the test survives the renumber.
 */
export function migrationUnit(sliceId: string): MigrationUnit {
  const draft = readDrafts(join(MIGRATIONS_FOLDER, 'drafts')).find(
    (candidate) => candidate.sliceId === sliceId,
  );
  if (draft !== undefined) {
    return { stopBefore: migrations.length, statements: draft.statements };
  }
  const suffix = `_${sliceId.toLowerCase().replaceAll('-', '_')}`;
  const index = journal.entries.findIndex((entry) => entry.tag.endsWith(suffix));
  const numbered = migrations[index];
  if (index < 0 || numbered === undefined) {
    throw new Error(`no draft and no numbered migration for slice ${sliceId}`);
  }
  return { stopBefore: index, statements: numbered.sql };
}

export interface MigrationServer {
  /** Container superuser pool on the default database: fixtures and catalog inspection. Bypasses RLS. */
  readonly admin: pg.Pool;
  readonly defaultDatabase: string;
  urlFor(database: string, role?: typeof MIGRATOR): string;
  /** A database owned by the migrator, with the migrations before `stopBefore` applied. */
  database(
    name: string,
    stopBefore: number,
  ): Promise<{ readonly owner: pg.Pool; readonly superuser: pg.Pool }>;
  /** A database owned by the migrator with everything applied, as a deployment has it. */
  fullDatabase(name: string): Promise<{ readonly owner: pg.Pool; readonly superuser: pg.Pool }>;
  stop(): Promise<void>;
}

export async function startMigrationServer(): Promise<MigrationServer> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase('pm')
    .withCopyFilesToContainer([...POSTGRES_INIT_FILES])
    .start();
  await prepareTemplateDatabase(container.getConnectionUri());
  const shutdown = createPoolShutdownGuard();
  const urlFor = (database: string, role?: typeof MIGRATOR): string => {
    const credentials =
      role === undefined
        ? `${container.getUsername()}:${container.getPassword()}`
        : `${role.user}:${role.password}`;
    return `postgres://${credentials}@${container.getHost()}:${String(container.getPort())}/${database}`;
  };
  const closers: (() => Promise<void>)[] = [];
  const openPool = (connectionString: string): pg.Pool => {
    const pool = shutdown.watch(new pg.Pool({ connectionString, max: POOL_MAX }));
    closers.push(closablePool(pool));
    return pool;
  };
  const admin = openPool(container.getConnectionUri());
  const open = async (name: string, stopBefore: number | 'all') => {
    const superuser =
      name === container.getDatabase()
        ? admin
        : openPool(urlFor(name));
    if (name !== container.getDatabase()) {
      await admin.query(`create database ${name} owner pm_migrator`);
    }
    await superuser.query('alter schema public owner to pm_migrator');
    const owner = openPool(urlFor(name, MIGRATOR));
    if (stopBefore === 'all') {
      await applyAllMigrations(owner);
    } else {
      for (const migration of migrations.slice(0, stopBefore)) {
        for (const statement of migration.sql) await owner.query(statement);
      }
    }
    return { owner, superuser };
  };
  return {
    admin,
    defaultDatabase: container.getDatabase(),
    urlFor,
    database: open,
    fullDatabase: (name) => open(name, 'all'),
    stop: async () => {
      shutdown.beginShutdown();
      await Promise.all(closers.map((close) => close()));
      await container.stop();
    },
  };
}

/** Applies a migration's statements the way drizzle does: all of them in one transaction. */
export async function applyUnit(owner: pg.Pool, unit: MigrationUnit): Promise<void> {
  const client = await owner.connect();
  try {
    await client.query('begin');
    for (const statement of unit.statements) {
      if (statement.trim() !== '') await client.query(statement);
    }
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}
