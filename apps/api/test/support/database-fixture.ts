import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { createPool } from '../../src/platform/database/create-pool.js';
import { Database } from '../../src/platform/database/database.js';
import { projects, tenants } from '../../src/platform/database/schema/index.js';

/** Keep in sync with infra/docker/docker-compose.yml. */
const POSTGRES_IMAGE = 'postgres:18.7-alpine';
const ROLES_SCRIPT = fileURLToPath(
  new URL('../../../../infra/docker/postgres/init/01-roles.sql', import.meta.url),
);
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

export const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

export interface DatabaseFixture {
  readonly container: StartedPostgreSqlContainer;
  /** The schema owner `pm_migrator`: runs migrations, subject to RLS because tables are forced. */
  readonly ownerPool: pg.Pool;
  /** Container superuser: provisioning and fixtures. Superusers bypass RLS even when it is forced. */
  readonly adminPool: pg.Pool;
  /** The application's runtime handle, connected as `pm_app` over a single connection. */
  readonly database: Database;
  stop(): Promise<void>;
}

/**
 * Starts a throwaway Postgres with the production role model, applies the real
 * migrations, and seeds two tenants with projects. Each integration test file
 * starts its own so the files can run in parallel and never share state.
 */
export async function startDatabaseFixture(): Promise<DatabaseFixture> {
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
  const ownerPool = new pg.Pool({
    connectionString: urlFor('pm_migrator', 'pm_migrator_dev'),
    max: 2,
  });
  await migrate(drizzle(ownerPool), { migrationsFolder: MIGRATIONS_FOLDER });
  const adminPool = new pg.Pool({ connectionString: container.getConnectionUri(), max: 2 });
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
  // reuses the same session and would expose any leaked tenant setting.
  const database = new Database(
    createPool(
      {
        url: urlFor('pm_app', 'pm_app_dev'),
        poolMax: 1,
        connectTimeoutMs: 5_000,
        statementTimeoutMs: 10_000,
      },
      (error) => {
        throw error;
      },
    ),
  );

  return {
    container,
    ownerPool,
    adminPool,
    database,
    async stop() {
      await database.onApplicationShutdown();
      await ownerPool.end();
      await adminPool.end();
      await container.stop();
    },
  };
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
