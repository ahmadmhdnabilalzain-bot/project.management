import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { createPool } from '../../src/platform/database/create-pool.js';
import { Database } from '../../src/platform/database/database.js';
import { projects, tenants } from '../../src/platform/database/schema/index.js';
import { POSTGRES_IMAGE } from './postgres-image.js';
import { createPoolShutdownGuard } from './pool-shutdown.js';

/** Keep in sync with infra/docker/docker-compose.yml. */
const ROLES_SCRIPT = fileURLToPath(
  new URL('../../../../infra/docker/postgres/init/01-roles.sql', import.meta.url),
);
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

export const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/**
 * A real Postgres with every migration applied, two tenants and three projects,
 * for the tenant-isolation integration tests. Each test file starts its own.
 */
export interface TenantIsolationHarness {
  readonly container: StartedPostgreSqlContainer;
  readonly ownerPool: pg.Pool;
  /** Container superuser: provisioning and fixtures. Superusers bypass RLS even when it is forced. */
  readonly adminPool: pg.Pool;
  /** The runtime role `pm_app`, on a single connection. */
  readonly database: Database;
  stop(): Promise<void>;
}

// Drizzle wraps driver errors in a DrizzleQueryError; the Postgres message is its `cause`.
export async function failureMessage(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt;
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    return cause instanceof Error ? cause.message : String(error);
  }
  throw new Error('expected the statement to fail');
}

export const projectNames = (rows: { name: string }[]): string[] =>
  rows.map((row) => row.name).sort();

export async function startTenantIsolationHarness(): Promise<TenantIsolationHarness> {
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase('pm')
    // Same bootstrap script as local dev: creates pm_migrator and pm_app.
    .withCopyFilesToContainer([
      { source: ROLES_SCRIPT, target: '/docker-entrypoint-initdb.d/01-roles.sql' },
    ])
    .start();
  const urlFor = (role: string, password: string): string =>
    `postgres://${role}:${password}@${container.getHost()}:${String(container.getPort())}/${container.getDatabase()}`;

  // Migrations run as the schema owner, exactly as in a real deployment. The owner
  // is subject to RLS (FORCE), so tenant fixtures are provisioned as the superuser.
  const shutdown = createPoolShutdownGuard();
  const ownerPool = shutdown.watch(
    new pg.Pool({
      connectionString: urlFor('pm_migrator', 'pm_migrator_dev'),
      max: 2,
    }),
  );
  await migrate(drizzle(ownerPool), { migrationsFolder: MIGRATIONS_FOLDER });
  const adminPool = shutdown.watch(
    new pg.Pool({ connectionString: container.getConnectionUri(), max: 2 }),
  );
  const admin = drizzle(adminPool);
  await admin.insert(tenants).values([
    { id: TENANT_A, name: 'Tenant A' },
    { id: TENANT_B, name: 'Tenant B' },
  ]);
  await admin.insert(projects).values([
    { tenantId: TENANT_A, name: 'A / Tower 1' },
    { tenantId: TENANT_A, name: 'A / Tower 2' },
    { tenantId: TENANT_B, name: 'B / Villa' },
  ]);

  // The application connects as pm_app with a single connection, so every query
  // below reuses the same session and would expose any leaked tenant setting.
  const database = new Database(
    createPool(
      {
        url: urlFor('pm_app', 'pm_app_dev'),
        poolMax: 1,
        connectTimeoutMs: 5_000,
        statementTimeoutMs: 10_000,
      },
      shutdown.onIdleClientError,
    ),
    10_000,
  );

  return {
    container,
    ownerPool,
    adminPool,
    database,
    async stop() {
      shutdown.beginShutdown();
      await database.onApplicationShutdown();
      await ownerPool.end();
      await adminPool.end();
      await container.stop();
    },
  };
}
