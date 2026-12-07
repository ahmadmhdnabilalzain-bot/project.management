import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool } from '../src/platform/database/create-pool.js';
import { Database } from '../src/platform/database/database.js';
import { projects, tenants } from '../src/platform/database/schema/index.js';

/** Keep in sync with infra/docker/docker-compose.yml. */
const POSTGRES_IMAGE = 'postgres:18.7-alpine';
const ROLES_SCRIPT = fileURLToPath(
  new URL('../../../infra/docker/postgres/init/01-roles.sql', import.meta.url),
);
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../drizzle', import.meta.url));

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

let container: StartedPostgreSqlContainer;
let ownerPool: pg.Pool;
let database: Database;

function urlFor(role: string, password: string): string {
  return `postgres://${role}:${password}@${container.getHost()}:${String(container.getPort())}/${container.getDatabase()}`;
}

beforeAll(async () => {
  container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase('pm')
    // Same bootstrap script as local dev: creates pm_migrator and pm_app.
    .withCopyFilesToContainer([
      { source: ROLES_SCRIPT, target: '/docker-entrypoint-initdb.d/01-roles.sql' },
    ])
    .start();

  // Migrations and fixtures run as the schema owner, exactly as in a real deployment.
  ownerPool = new pg.Pool({ connectionString: urlFor('pm_migrator', 'pm_migrator_dev'), max: 2 });
  const owner = drizzle(ownerPool);
  await migrate(owner, { migrationsFolder: MIGRATIONS_FOLDER });
  await owner.insert(tenants).values([
    { id: TENANT_A, name: 'Tenant A' },
    { id: TENANT_B, name: 'Tenant B' },
  ]);
  await owner.insert(projects).values([
    { tenantId: TENANT_A, name: 'A / Tower 1' },
    { tenantId: TENANT_A, name: 'A / Tower 2' },
    { tenantId: TENANT_B, name: 'B / Villa' },
  ]);

  // The application connects as pm_app with a single connection, so every query
  // below reuses the same session and would expose any leaked tenant setting.
  database = new Database(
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
});

afterAll(async () => {
  await database.onApplicationShutdown();
  await ownerPool.end();
  await container.stop();
});

// Drizzle wraps driver errors in a DrizzleQueryError; the Postgres message is its `cause`.
async function failureMessage(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt;
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    return cause instanceof Error ? cause.message : String(error);
  }
  throw new Error('expected the statement to fail');
}

const projectNames = (rows: { name: string }[]): string[] => rows.map((row) => row.name).sort();

describe('tenant isolation (row-level security)', () => {
  it('tenant A reads only tenant A projects', async () => {
    const rows = await database.withTenant(TENANT_A, (tx) => tx.select().from(projects));

    expect(projectNames(rows)).toEqual(['A / Tower 1', 'A / Tower 2']);
  });

  it('tenant B cannot see tenant A projects, even when asking for them by id', async () => {
    const [aProject] = await database.withTenant(TENANT_A, (tx) =>
      tx.select().from(projects).limit(1),
    );
    expect(aProject).toBeDefined();

    const rows = await database.withTenant(TENANT_B, (tx) =>
      tx
        .select()
        .from(projects)
        .where(eq(projects.id, aProject?.id ?? '')),
    );

    expect(rows).toEqual([]);
  });

  it('a query without tenant context returns no rows', async () => {
    const rows = await database.client.select().from(projects);

    expect(rows).toEqual([]);
  });

  it('a connection reused after withTenant does not keep the previous tenant', async () => {
    await database.withTenant(TENANT_A, (tx) => tx.select().from(projects));

    const rows = await database.client.select().from(projects);

    expect(rows).toEqual([]);
  });

  it('refuses to insert a project into another tenant', async () => {
    const attempt = database.withTenant(TENANT_A, (tx) =>
      tx.insert(projects).values({ tenantId: TENANT_B, name: 'Smuggled' }),
    );

    expect(await failureMessage(attempt)).toMatch(/row-level security/i);
  });

  it('updates and deletes cannot touch another tenant rows', async () => {
    const updated = await database.withTenant(TENANT_A, (tx) =>
      tx
        .update(projects)
        .set({ name: 'Hijacked' })
        .where(eq(projects.name, 'B / Villa'))
        .returning(),
    );
    const deleted = await database.withTenant(TENANT_A, (tx) =>
      tx.delete(projects).where(eq(projects.name, 'B / Villa')).returning(),
    );

    expect(updated).toEqual([]);
    expect(deleted).toEqual([]);
    const survivors = await database.withTenant(TENANT_B, (tx) => tx.select().from(projects));
    expect(projectNames(survivors)).toEqual(['B / Villa']);
  });

  it('a tenant sees only its own tenant row', async () => {
    const rows = await database.withTenant(TENANT_A, (tx) => tx.select().from(tenants));

    expect(rows.map((row) => row.name)).toEqual(['Tenant A']);
  });
});

describe('database role model', () => {
  it('the runtime role can neither bypass row-level security nor own the tables', async () => {
    const roles = await ownerPool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      `select rolsuper, rolbypassrls from pg_roles where rolname = 'pm_app'`,
    );
    const owners = await ownerPool.query<{ tableowner: string }>(
      `select tableowner from pg_tables where schemaname = 'public' and tablename in ('projects', 'tenants')`,
    );

    expect(roles.rows).toEqual([{ rolsuper: false, rolbypassrls: false }]);
    expect(owners.rows.map((row) => row.tableowner)).toEqual(['pm_migrator', 'pm_migrator']);
  });

  it('the runtime role cannot run DDL', async () => {
    const attempt = database.client.execute('create table pm_escape (id int)');

    expect(await failureMessage(attempt)).toMatch(/permission denied/i);
  });

  it('enforces the project foreign key and NOT NULL tenant at the database level', async () => {
    const orphan = ownerPool.query(
      `insert into projects (tenant_id, name) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'Orphan')`,
    );
    const nameless = ownerPool.query(`insert into projects (tenant_id, name) values ($1, null)`, [
      TENANT_A,
    ]);

    await expect(orphan).rejects.toThrow(/foreign key/i);
    await expect(nameless).rejects.toThrow(/not-null/i);
  });
});
