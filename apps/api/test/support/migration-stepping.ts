import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import pg from 'pg';
import { createPoolShutdownGuard } from './pool-shutdown.js';
import { POSTGRES_IMAGE } from './postgres-image.js';

/**
 * Runs the migrations one at a time against a real Postgres, so a test can stop
 * before migration N, insert rows the way they looked then, and apply N.
 */

const ROLES_SCRIPT = fileURLToPath(
  new URL('../../../../infra/docker/postgres/init/01-roles.sql', import.meta.url),
);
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

/** Where a migration sits in the journal, found by the name after its number so a renumber does not break callers. */
export function migrationIndex(name: string): number {
  const index = journal.entries.findIndex((entry) => entry.tag.endsWith(`_${name}`));
  if (index < 0) throw new Error(`no migration named ${name} in the journal`);
  return index;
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
  stop(): Promise<void>;
}

export async function startMigrationServer(): Promise<MigrationServer> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase('pm')
    .withCopyFilesToContainer([
      { source: ROLES_SCRIPT, target: '/docker-entrypoint-initdb.d/01-roles.sql' },
    ])
    .start();
  const shutdown = createPoolShutdownGuard();
  const urlFor = (database: string, role?: typeof MIGRATOR): string => {
    const credentials =
      role === undefined
        ? `${container.getUsername()}:${container.getPassword()}`
        : `${role.user}:${role.password}`;
    return `postgres://${credentials}@${container.getHost()}:${String(container.getPort())}/${database}`;
  };
  const admin = shutdown.watch(
    new pg.Pool({ connectionString: container.getConnectionUri(), max: POOL_MAX }),
  );
  const open = async (name: string, stopBefore: number) => {
    const superuser =
      name === container.getDatabase()
        ? admin
        : shutdown.watch(new pg.Pool({ connectionString: urlFor(name), max: POOL_MAX }));
    if (name !== container.getDatabase()) {
      await admin.query(`create database ${name} owner pm_migrator`);
    }
    await superuser.query('alter schema public owner to pm_migrator');
    const owner = shutdown.watch(
      new pg.Pool({ connectionString: urlFor(name, MIGRATOR), max: POOL_MAX }),
    );
    for (const migration of migrations.slice(0, stopBefore)) {
      for (const statement of migration.sql) await owner.query(statement);
    }
    return { owner, superuser };
  };
  return {
    admin,
    defaultDatabase: container.getDatabase(),
    urlFor,
    database: open,
    stop: async () => {
      shutdown.beginShutdown();
      await admin.end();
      await container.stop();
    },
  };
}

/** Applies one migration the way drizzle does: all its statements in one transaction. */
export async function applyMigration(owner: pg.Pool, index: number): Promise<void> {
  const migration = migrations[index];
  if (migration === undefined) throw new Error(`no migration at index ${String(index)}`);
  const client = await owner.connect();
  try {
    await client.query('begin');
    for (const statement of migration.sql) await client.query(statement);
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}
