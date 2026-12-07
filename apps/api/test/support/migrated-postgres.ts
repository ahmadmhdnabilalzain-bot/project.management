import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { createPool } from '../../src/platform/database/create-pool.js';
import { Database } from '../../src/platform/database/database.js';
import { POSTGRES_IMAGE } from './postgres-image.js';
import { createPoolShutdownGuard } from './pool-shutdown.js';
import { POSTGRES_INIT_FILES } from './postgres-init-scripts.js';

const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

const POOL_TIMEOUT_MS = 10_000;
const CONNECT_TIMEOUT_MS = 5_000;
const MIGRATION_POOL_MAX = 2;

/** A real Postgres with every migration applied from empty, as in a deployment. */
export interface MigratedPostgres {
  /** Container superuser: fixtures and catalog inspection. Bypasses RLS. */
  readonly adminPool: pg.Pool;
  /** The runtime role `pm_app` (no BYPASSRLS, not the owner), with `poolMax` connections. */
  createAppDatabase(poolMax: number): Database;
  stop(): Promise<void>;
}

export async function startMigratedPostgres(): Promise<MigratedPostgres> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase('pm')
    .withCopyFilesToContainer([...POSTGRES_INIT_FILES])
    .start();
  const urlFor = (role: string, password: string): string =>
    `postgres://${role}:${password}@${container.getHost()}:${String(container.getPort())}/${container.getDatabase()}`;

  const shutdown = createPoolShutdownGuard();

  const ownerPool = shutdown.watch(
    new pg.Pool({
      connectionString: urlFor('pm_migrator', 'pm_migrator_dev'),
      max: MIGRATION_POOL_MAX,
    }),
  );
  await migrate(drizzle(ownerPool), { migrationsFolder: MIGRATIONS_FOLDER });
  await ownerPool.end();

  const adminPool = shutdown.watch(
    new pg.Pool({
      connectionString: container.getConnectionUri(),
      max: MIGRATION_POOL_MAX,
    }),
  );
  const databases: Database[] = [];
  return {
    adminPool,
    createAppDatabase(poolMax) {
      const database = new Database(
        createPool(
          {
            url: urlFor('pm_app', 'pm_app_dev'),
            poolMax,
            connectTimeoutMs: CONNECT_TIMEOUT_MS,
            statementTimeoutMs: POOL_TIMEOUT_MS,
          },
          shutdown.onIdleClientError,
        ),
        POOL_TIMEOUT_MS,
      );
      databases.push(database);
      return database;
    },
    async stop() {
      shutdown.beginShutdown();
      await Promise.all(databases.map((database) => database.onApplicationShutdown()));
      await adminPool.end();
      await container.stop();
    },
  };
}
