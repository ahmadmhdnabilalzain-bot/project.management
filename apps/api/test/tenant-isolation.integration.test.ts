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
/** Container superuser: provisioning and fixtures. Superusers bypass RLS even when it is forced. */
let adminPool: pg.Pool;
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

  // Migrations run as the schema owner, exactly as in a real deployment. The owner
  // is subject to RLS (FORCE), so tenant fixtures are provisioned as the superuser.
  ownerPool = new pg.Pool({ connectionString: urlFor('pm_migrator', 'pm_migrator_dev'), max: 2 });
  await migrate(drizzle(ownerPool), { migrationsFolder: MIGRATIONS_FOLDER });
  adminPool = new pg.Pool({ connectionString: container.getConnectionUri(), max: 2 });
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
  await adminPool.end();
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

  it('refuses to move a project to another tenant by updating tenant_id', async () => {
    const attempt = database.withTenant(TENANT_A, (tx) =>
      tx.update(projects).set({ tenantId: TENANT_B }).where(eq(projects.name, 'A / Tower 1')),
    );

    expect(await failureMessage(attempt)).toMatch(/row-level security/i);
    const stillA = await database.withTenant(TENANT_A, (tx) => tx.select().from(projects));
    expect(projectNames(stillA)).toEqual(['A / Tower 1', 'A / Tower 2']);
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
    const roles = await adminPool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      `select rolsuper, rolbypassrls from pg_roles where rolname = 'pm_app'`,
    );
    const owners = await adminPool.query<{ tableowner: string }>(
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
    const orphan = adminPool.query(
      `insert into projects (tenant_id, name) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'Orphan')`,
    );
    const nameless = adminPool.query(`insert into projects (tenant_id, name) values ($1, null)`, [
      TENANT_A,
    ]);

    await expect(orphan).rejects.toThrow(/foreign key/i);
    await expect(nameless).rejects.toThrow(/not-null/i);
  });
});

describe('row-level security fitness function', () => {
  // Future modules cannot forget RLS: every table in `public` must follow the pattern.
  it('every table with RLS enabled also forces it, and every tenant_id table has RLS', async () => {
    const { rows } = await adminPool.query<{
      table_name: string;
      rls_enabled: boolean;
      rls_forced: boolean;
      has_tenant_id: boolean;
    }>(
      `select c.relname as table_name,
              c.relrowsecurity as rls_enabled,
              c.relforcerowsecurity as rls_forced,
              exists (
                select 1 from pg_attribute a
                where a.attrelid = c.oid and a.attname = 'tenant_id'
                  and a.attnum > 0 and not a.attisdropped
              ) as has_tenant_id
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p')
        order by c.relname`,
    );

    const missingForce = rows.filter((row) => row.rls_enabled && !row.rls_forced);
    const tenantTableWithoutRls = rows.filter((row) => row.has_tenant_id && !row.rls_enabled);

    // Guard against a vacuous pass if the catalog query ever matches nothing.
    expect(rows.length).toBeGreaterThan(0);
    expect(missingForce.map((row) => row.table_name)).toEqual([]);
    expect(tenantTableWithoutRls.map((row) => row.table_name)).toEqual([]);
  });
});
