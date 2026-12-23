import pg from 'pg';
import { createPool } from '../../src/platform/database/create-pool.js';
import { Database } from '../../src/platform/database/database.js';
import { type DevRole, type PostgresFixture, startPostgres } from './infrastructure.js';

/**
 * Migrated databases that hold no tenant, one per test: what an operator finds after a deploy.
 * A copy each time, because audit rows cannot be removed.
 */

const POOL_MAX = 4;
const ADMIN_POOL_MAX = 2;
const CONNECT_TIMEOUT_MS = 5_000;
const STATEMENT_TIMEOUT_MS = 10_000;
const TEMPLATE = 'empty_installation';

export interface EmptyInstallation {
  /** The schema owner, as the operator's command connects. */
  readonly owner: Database;
  /** The application's login. */
  readonly app: Database;
  /** The same two logins as connection strings, for a process a test starts. */
  readonly urls: { readonly owner: string; readonly app: string };
  /** Superuser, for looking at what was written. */
  readonly admin: pg.Pool;
  close(): Promise<void>;
}

export interface EmptyInstallations {
  create(): Promise<EmptyInstallation>;
  stop(): Promise<void>;
}

function inDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

function databaseFor(postgres: PostgresFixture, role: DevRole, name: string): Database {
  const pool = createPool(
    {
      url: inDatabase(postgres.urlFor(role), name),
      poolMax: POOL_MAX,
      connectTimeoutMs: CONNECT_TIMEOUT_MS,
      statementTimeoutMs: STATEMENT_TIMEOUT_MS,
    },
    () => undefined,
  );
  return new Database(pool, STATEMENT_TIMEOUT_MS);
}

export async function startEmptyInstallations(): Promise<EmptyInstallations> {
  const postgres = await startPostgres();
  const superuser = postgres.adminPool.options.connectionString ?? '';
  const maintenance = new pg.Client({ connectionString: inDatabase(superuser, 'template1') });
  await maintenance.connect();
  // Before anything connects to it: a database with sessions cannot be copied.
  await maintenance.query(`create database ${TEMPLATE} template pm`);
  let cases = 0;

  return {
    create: async () => {
      cases += 1;
      const name = `case_${String(cases)}`;
      await maintenance.query(`create database ${name} template ${TEMPLATE}`);
      const admin = new pg.Pool({
        connectionString: inDatabase(superuser, name),
        max: ADMIN_POOL_MAX,
      });
      const owner = databaseFor(postgres, 'pm_migrator', name);
      const app = databaseFor(postgres, 'pm_app', name);
      return {
        owner,
        app,
        admin,
        urls: {
          owner: inDatabase(postgres.urlFor('pm_migrator'), name),
          app: inDatabase(postgres.urlFor('pm_app'), name),
        },
        close: async () => {
          await owner.onApplicationShutdown();
          await app.onApplicationShutdown();
          await admin.end();
        },
      };
    },
    stop: async () => {
      await maintenance.end();
      await postgres.stop();
    },
  };
}
