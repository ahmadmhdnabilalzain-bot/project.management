import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { createPool } from '../../src/platform/database/create-pool.js';
import { Database } from '../../src/platform/database/database.js';
import { POSTGRES_IMAGE } from './postgres-image.js';
import { POSTGRES_INIT_FILES } from './postgres-init-scripts.js';
import { createPoolShutdownGuard } from './pool-shutdown.js';
import { applyAllMigrations } from './apply-migrations.js';

const POOL_TIMEOUT_MS = 10_000;
const CONNECT_TIMEOUT_MS = 5_000;
const MIGRATION_POOL_MAX = 2;
/** A lock test holds one connection, blocks a second and watches with a third. */
const ADMIN_POOL_MAX = 4;

/** A real Postgres with every migration applied from empty, as in a deployment. */
export interface MigratedPostgres {
  /** Container superuser: fixtures and catalog inspection. Bypasses RLS. */
  readonly adminPool: pg.Pool;
  /** The runtime role `pm_app` (no BYPASSRLS, not the owner), with `poolMax` connections. */
  createAppDatabase(poolMax: number): Database;
  /** The read-only login of the verifications (`pm_auditor`). */
  createAuditorDatabase(poolMax: number): Database;
  /** The abandoned-upload sweeper's role (`pm_attachment_sweeper`). */
  createSweeperDatabase(poolMax: number): Database;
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
  await applyAllMigrations(ownerPool);
  await ownerPool.end();

  const adminPool = shutdown.watch(
    new pg.Pool({
      connectionString: container.getConnectionUri(),
      max: ADMIN_POOL_MAX,
    }),
  );
  const databases: Database[] = [];
  const databaseFor = (role: string, password: string, poolMax: number): Database => {
    const database = new Database(
      createPool(
        {
          url: urlFor(role, password),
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
  };

  return {
    adminPool,
    createAppDatabase: (poolMax) => databaseFor('pm_app', 'pm_app_dev', poolMax),
    createAuditorDatabase: (poolMax) => databaseFor('pm_auditor', 'pm_auditor_dev', poolMax),
    createSweeperDatabase: (poolMax) =>
      databaseFor('pm_attachment_sweeper', 'pm_attachment_sweeper_dev', poolMax),
    async stop() {
      shutdown.beginShutdown();
      await Promise.all(databases.map((database) => database.onApplicationShutdown()));
      await adminPool.end();
      await container.stop();
    },
  };
}
