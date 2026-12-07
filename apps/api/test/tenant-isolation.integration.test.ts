import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findRlsViolations } from './support/rls-fitness.js';
import { loadConfig } from '../src/config/index.js';
import { createLoggerOptions } from '../src/platform/logging/logger-options.js';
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

/**
 * Tables that are deliberately exempt from tenant RLS: "schema.table" -> why a
 * reviewer accepted it. Empty today. Adding an entry is a security decision.
 */
const RLS_ALLOWLIST: Readonly<Record<string, string>> = {};

/** Tables whose owning-tenant column is not `tenant_id`. The tenants table is keyed by its own id. */
const RLS_TENANT_COLUMNS: Readonly<Record<string, string>> = { 'public.tenants': 'id' };

describe('row-level security fitness function', () => {
  // Future modules cannot forget RLS: the live catalogue is checked on every run.
  it('every application table enables and forces RLS, and every policy is tenant-scoped', async () => {
    const violations = await findRlsViolations(adminPool, {
      allowlist: RLS_ALLOWLIST,
      tenantColumns: RLS_TENANT_COLUMNS,
    });

    expect(violations).toEqual([]);
  });

  it('actually inspects the application tables (guards against a vacuous pass)', async () => {
    const { rows } = await adminPool.query<{ count: string }>(
      `select count(*) from pg_policies where schemaname = 'public'`,
    );

    expect(Number(rows[0]?.count)).toBeGreaterThan(0);
  });
});

describe('row-level security fitness function: the checker itself', () => {
  it('refuses to pass when an unrestricted scan finds no application tables', async () => {
    // A catalogue query that matches nothing must be an error, not a clean bill of health.
    await adminPool.query('drop database if exists fitness_empty');
    await adminPool.query('create database fitness_empty');
    const emptyUrl = new URL(container.getConnectionUri());
    emptyUrl.pathname = '/fitness_empty';
    const emptyPool = new pg.Pool({ connectionString: emptyUrl.toString(), max: 1 });
    try {
      await expect(findRlsViolations(emptyPool)).rejects.toThrow(/found no application tables/);
    } finally {
      await emptyPool.end();
      await adminPool.query('drop database fitness_empty');
    }
  });

  // Each case builds a deliberately bad table in a scratch schema and expects the rule to fire.
  const SCRATCH = 'fitness_probe';
  const probe = async (
    setup: string,
    allowlist: Readonly<Record<string, string>> = {},
    tenantColumns: Readonly<Record<string, string>> = {},
  ) => {
    await adminPool.query(`drop schema if exists ${SCRATCH} cascade; create schema ${SCRATCH};`);
    try {
      await adminPool.query(setup);
      return await findRlsViolations(adminPool, { schemas: [SCRATCH], allowlist, tenantColumns });
    } finally {
      await adminPool.query(`drop schema ${SCRATCH} cascade`);
    }
  };

  it('flags a table with RLS disabled even though it has no tenant_id column', async () => {
    const violations = await probe(`create table ${SCRATCH}.notes (id int)`);

    expect(violations).toEqual([
      expect.objectContaining({ table: `${SCRATCH}.notes`, rule: 'rls-not-enabled' }),
    ]);
  });

  it('flags a table that enables RLS but does not force it', async () => {
    const violations = await probe(
      `create table ${SCRATCH}.notes (id int); alter table ${SCRATCH}.notes enable row level security;`,
    );

    expect(violations).toEqual([
      expect.objectContaining({ table: `${SCRATCH}.notes`, rule: 'rls-not-forced' }),
    ]);
  });

  it('flags a policy whose USING expression does not reference app.tenant_id', async () => {
    const violations = await probe(
      `create table ${SCRATCH}.notes (id int);
       alter table ${SCRATCH}.notes enable row level security;
       alter table ${SCRATCH}.notes force row level security;
       create policy open_door on ${SCRATCH}.notes using (true);`,
    );

    expect(violations).toEqual([
      expect.objectContaining({
        rule: 'policy-not-tenant-scoped',
        detail: expect.stringContaining('USING') as unknown,
      }),
    ]);
  });

  it('flags a policy whose WITH CHECK expression does not reference app.tenant_id', async () => {
    const violations = await probe(
      `create table ${SCRATCH}.notes (tenant_id uuid);
       alter table ${SCRATCH}.notes enable row level security;
       alter table ${SCRATCH}.notes force row level security;
       create policy half_open on ${SCRATCH}.notes
         using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
         with check (true);`,
    );

    expect(violations).toEqual([
      expect.objectContaining({
        rule: 'policy-not-tenant-scoped',
        detail: expect.stringContaining('WITH CHECK') as unknown,
      }),
    ]);
  });

  it.each([
    ['an OR that makes it always true', `true or current_setting('app.tenant_id', true) is null`],
    [
      'an OR with a true branch after the tenant check',
      `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid or true`,
    ],
    [
      'a negated tenant check',
      `not (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`,
    ],
    [
      'the setting compared against something other than the tenant column',
      `current_setting('app.tenant_id', true) = 'x'`,
    ],
    [
      'an extra predicate that is not reviewed',
      `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and tenant_id is not null`,
    ],
    ['a cast without the nullif guard', `tenant_id = current_setting('app.tenant_id', true)::uuid`],
    ['a different column', `id = nullif(current_setting('app.tenant_id', true), '')::uuid`],
  ])('flags a leaky policy: %s', async (_reason, using) => {
    const violations = await probe(
      `create table ${SCRATCH}.notes (tenant_id uuid, id uuid);
       alter table ${SCRATCH}.notes enable row level security;
       alter table ${SCRATCH}.notes force row level security;
       create policy leaky on ${SCRATCH}.notes using (${using});`,
    );

    expect(violations).toEqual([expect.objectContaining({ rule: 'policy-not-tenant-scoped' })]);
  });

  it('accepts a table keyed by a different column only when that column is declared', async () => {
    const setup = `create table ${SCRATCH}.tenants (id uuid);
       alter table ${SCRATCH}.tenants enable row level security;
       alter table ${SCRATCH}.tenants force row level security;
       create policy own_row on ${SCRATCH}.tenants
         using (id = nullif(current_setting('app.tenant_id', true), '')::uuid);`;

    await expect(probe(setup)).resolves.toHaveLength(1);
    await expect(probe(setup, {}, { [`${SCRATCH}.tenants`]: 'id' })).resolves.toEqual([]);
  });

  it('accepts a forced table whose policy is scoped by app.tenant_id', async () => {
    const violations = await probe(
      `create table ${SCRATCH}.notes (tenant_id uuid);
       alter table ${SCRATCH}.notes enable row level security;
       alter table ${SCRATCH}.notes force row level security;
       create policy scoped on ${SCRATCH}.notes
         using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);`,
    );

    expect(violations).toEqual([]);
  });

  it('exempts only allowlisted tables, and an allowlist entry needs a reason', async () => {
    const setup = `create table ${SCRATCH}.reference_data (code text)`;

    await expect(
      probe(setup, { [`${SCRATCH}.reference_data`]: 'Global lookup table, no tenant data.' }),
    ).resolves.toEqual([]);
    await expect(probe(setup, { [`${SCRATCH}.reference_data`]: ' ' })).rejects.toThrow(
      /needs a reason/,
    );
  });
});

describe('logging a real database error (threat model T-29)', () => {
  it('never writes the conflicting key, the bound values or the server detail to the log', async () => {
    const [existing] = await database.withTenant(TENANT_A, (tx) =>
      tx.select().from(projects).limit(1),
    );
    expect(existing).toBeDefined();
    const attempt = database.withTenant(TENANT_A, (tx) =>
      tx
        .insert(projects)
        .values({ id: existing?.id ?? '', tenantId: TENANT_A, name: 'BOUND-NAME-VALUE' }),
    );
    const error = await attempt.then(
      () => undefined,
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(Error);

    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        lines.push(chunk.toString());
        callback();
      },
    });
    const config = loadConfig({
      DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
      DEPLOYMENT_PROFILE: 'local',
    });
    pino(createLoggerOptions(config), sink).error({ err: error }, 'insert failed');

    const logged = lines.join('');
    expect(logged).toContain('23505');
    expect(logged).not.toContain('BOUND-NAME-VALUE');
    expect(logged).not.toContain(existing?.id ?? 'unreachable');
    expect(logged).not.toContain('already exists');
  });
});
