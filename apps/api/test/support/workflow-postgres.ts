import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { createPool } from '../../src/platform/database/create-pool.js';
import { Database } from '../../src/platform/database/database.js';
import { closablePool } from './close-pool.js';
import { startMigratedPostgres, type MigratedPostgres } from './migrated-postgres.js';

/**
 * A migrated Postgres for the workflow integration tests, plus a pool that connects as the
 * tick role `pm_timer`. In CI this is the shared Testcontainers harness. On a machine with no
 * Docker, set `PM_LOCAL_PG_SOCKET` (a socket directory) and `PM_LOCAL_PG_PORT` to point at a
 * local PostgreSQL 16 superuser; the harness then rebuilds database `pm_workflow_test` and the
 * three roles from `01-roles.sql` and the migrations, exactly as the container would. Run such a
 * file alone (`--no-file-parallelism`): the local mode reuses one database name.
 */
export interface WorkflowPostgres extends MigratedPostgres {
  /** Connects as `pm_timer`: due timers across tenants and nothing else. */
  readonly timerPool: pg.Pool;
}

const ROLES_SCRIPT = fileURLToPath(
  new URL('../../../../infra/docker/postgres/init/01-roles.sql', import.meta.url),
);
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));
const LOCAL_DATABASE = 'pm_workflow_test';
const POOL_TIMEOUT_MS = 10_000;
const ROLE_NAMES = [
  'pm_app',
  'pm_migrator',
  'pm_relay',
  'pm_timer',
  'pm_workflow_definer',
  'pm_notification_definer',
] as const;

export async function startWorkflowPostgres(): Promise<WorkflowPostgres> {
  const socket = process.env['PM_LOCAL_PG_SOCKET'];
  const port = process.env['PM_LOCAL_PG_PORT'];
  if (socket !== undefined && port !== undefined) {
    return startLocal(socket, Number(port));
  }
  const postgres = await startMigratedPostgres();
  // The container pool is built from a connection string; reuse its host, port and database for pm_timer.
  const url = new URL(postgres.adminPool.options.connectionString ?? '');
  const timerPool = new pg.Pool({
    host: url.hostname,
    port: Number(url.port),
    database: url.pathname.slice(1),
    user: 'pm_timer',
    password: 'pm_timer_dev',
    max: 2,
  });
  const closeTimerPool = closablePool(timerPool);
  return {
    ...postgres,
    timerPool,
    async stop() {
      await closeTimerPool();
      await postgres.stop();
    },
  };
}

/** The roles script minus its psql-only `\gexec` lines, which a plain driver cannot run. */
function rolesScriptWithoutPsqlMetaCommands(): string {
  return readFileSync(ROLES_SCRIPT, 'utf8')
    .split('\n')
    .filter((line) => !line.includes('\\gexec'))
    .join('\n');
}

async function startLocal(socket: string, port: number): Promise<WorkflowPostgres> {
  const superuser = (database: string): pg.Pool =>
    new pg.Pool({ host: socket, port, user: 'postgres', database, max: 2 });
  const rolePool = (user: string, password: string, max: number): pg.Pool =>
    new pg.Pool({ host: socket, port, user, password, database: LOCAL_DATABASE, max });

  const bootstrap = superuser('postgres');
  await bootstrap.query(`drop database if exists ${LOCAL_DATABASE} with (force)`);
  for (const role of ROLE_NAMES) {
    await bootstrap.query(`drop role if exists ${role}`);
  }
  await bootstrap.query(`create database ${LOCAL_DATABASE}`);
  await bootstrap.end();

  const adminPool = superuser(LOCAL_DATABASE);
  await adminPool.query(rolesScriptWithoutPsqlMetaCommands());
  // psql's \gexec runs each SELECT's output as SQL; replay the two statements the script generates.
  await adminPool.query(`alter database ${LOCAL_DATABASE} owner to pm_migrator`);
  await adminPool.query(
    `grant connect on database ${LOCAL_DATABASE} to pm_app, pm_relay, pm_timer`,
  );

  const ownerPool = rolePool('pm_migrator', 'pm_migrator_dev', 2);
  await migrate(drizzle(ownerPool), { migrationsFolder: MIGRATIONS_FOLDER });
  await ownerPool.end();

  const databases: Database[] = [];
  const timerPool = rolePool('pm_timer', 'pm_timer_dev', 2);
  return {
    adminPool,
    timerPool,
    createAppDatabase(poolMax) {
      const database = new Database(
        createPool(
          {
            url: `postgres://pm_app:pm_app_dev@localhost/${LOCAL_DATABASE}?host=${encodeURIComponent(socket)}&port=${String(port)}`,
            poolMax,
            connectTimeoutMs: 5000,
            statementTimeoutMs: POOL_TIMEOUT_MS,
          },
          (error) => {
            throw error;
          },
        ),
        POOL_TIMEOUT_MS,
      );
      databases.push(database);
      return database;
    },
    async stop() {
      await Promise.all(databases.map((database) => database.onApplicationShutdown()));
      await timerPool.end();
      await adminPool.end();
    },
  };
}
