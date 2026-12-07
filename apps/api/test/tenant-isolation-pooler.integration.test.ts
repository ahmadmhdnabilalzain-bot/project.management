import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import {
  GenericContainer,
  Network,
  type StartedNetwork,
  type StartedTestContainer,
} from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool } from '../src/platform/database/create-pool.js';
import { Database } from '../src/platform/database/database.js';
import { projects, tenants } from '../src/platform/database/schema/index.js';
import { POSTGRES_IMAGE } from './support/postgres-image.js';
import { beginContainerShutdown, onIdleClientError } from './support/shutdown-guard.js';

/**
 * Row-level security must keep holding when the runtime connects through
 * PgBouncer in TRANSACTION pooling mode, which is how Neon's pooled endpoint
 * (`-pooler` host) works (docs/deployment/demo-render-neon.md, ADR-0005).
 *
 * The risk: in transaction mode many clients share few server connections, and
 * the server connection is handed to the next client with whatever session state
 * the previous one left behind. `withTenant` binds the tenant with a
 * transaction-local `set_config(..., true)`, so nothing should survive a commit.
 * This test proves it against a real pooler, and proves the pooler really
 * multiplexes (one server connection for every client), so a pass is not vacuous.
 *
 * Needs Docker (like the other integration tests, it does not skip without it).
 */

/** Pinned by digest; the same image is used by no other part of the stack. */
const PGBOUNCER_IMAGE =
  'edoburu/pgbouncer:v1.26.1-p0@sha256:488422e38cff912895d0d65d8963fcd306e6ac589a724398b6eb8e294e94d624';
const ROLES_SCRIPT = fileURLToPath(
  new URL('../../../infra/docker/postgres/init/01-roles.sql', import.meta.url),
);
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../drizzle', import.meta.url));

const POSTGRES_ALIAS = 'postgres';
const POOLER_PORT = 6432;
const DATABASE_NAME = 'pm';

/** Fixture pool sizes and counts. */
const FIXTURE_POOL_MAX = 2;
/** Clients competing for the pooler's single server connection. */
const CLIENT_POOL_MAX = 4;
const TIMEOUT_MS = 10_000;
/** Short enough to trip quickly, long below the client-side guard (this + 1 s). */
const SHORT_STATEMENT_TIMEOUT_MS = 300;
const SLEEP_SECONDS = 5;
const CONCURRENT_QUERIES = 12;
const ROUNDS = 15;
const TRANSACTIONS_PER_ROUND = 4;

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/**
 * Mirrors the properties of Neon's pooler that matter here (Neon connection-pooling
 * docs): transaction mode, no per-client server connection. One server connection in
 * total (`default_pool_size = 1`) makes every handover between clients observable.
 * `statement_timeout` is deliberately NOT in `ignore_startup_parameters`: PgBouncer then
 * rejects a client that sends it as a startup parameter, exactly as Neon's pooler does, so
 * this test fails if `createPool` ever sends one again. The timeout is bound per
 * transaction by `withTenant` instead.
 */
const PGBOUNCER_INI = `[databases]
${DATABASE_NAME} = host=${POSTGRES_ALIAS} port=5432 dbname=${DATABASE_NAME}

[pgbouncer]
listen_addr = 0.0.0.0
listen_port = ${String(POOLER_PORT)}
auth_type = scram-sha-256
auth_file = /etc/pgbouncer/userlist.txt
pool_mode = transaction
default_pool_size = 1
max_db_connections = 1
reserve_pool_size = 0
max_client_conn = 100
ignore_startup_parameters = extra_float_digits
`;
// Local development password of pm_app (infra/docker/postgres/init/01-roles.sql).
const PGBOUNCER_USERLIST = `"pm_app" "pm_app_dev"\n`;

let network: StartedNetwork;
let postgres: StartedPostgreSqlContainer;
let pooler: StartedTestContainer;
let ownerPool: pg.Pool;
let adminPool: pg.Pool;
/** The application's database handle, connected as `pm_app` THROUGH the pooler. */
let pooled: Database;
/** Same pooler, with a very short per-transaction statement timeout. */
let shortTimeout: Database;

beforeAll(async () => {
  network = await new Network().start();
  postgres = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase(DATABASE_NAME)
    .withNetwork(network)
    .withNetworkAliases(POSTGRES_ALIAS)
    .withCopyFilesToContainer([
      { source: ROLES_SCRIPT, target: '/docker-entrypoint-initdb.d/01-roles.sql' },
    ])
    .start();

  const direct = (role: string, password: string): string =>
    `postgres://${role}:${password}@${postgres.getHost()}:${String(postgres.getPort())}/${DATABASE_NAME}`;

  // Schema and fixtures go straight to Postgres, as in a real deployment (migrations
  // use the direct URL; provisioning needs a role that bypasses the forced RLS).
  ownerPool = new pg.Pool({
    connectionString: direct('pm_migrator', 'pm_migrator_dev'),
    max: FIXTURE_POOL_MAX,
  });
  ownerPool.on('error', onIdleClientError);
  await migrate(drizzle(ownerPool), { migrationsFolder: MIGRATIONS_FOLDER });
  adminPool = new pg.Pool({ connectionString: postgres.getConnectionUri(), max: FIXTURE_POOL_MAX });
  adminPool.on('error', onIdleClientError);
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

  // The entrypoint is bypassed on purpose: it generates a config from environment
  // variables, and this test supplies the exact config instead.
  pooler = await new GenericContainer(PGBOUNCER_IMAGE)
    .withNetwork(network)
    .withExposedPorts(POOLER_PORT)
    .withEntrypoint(['/usr/bin/pgbouncer'])
    .withCommand(['/etc/pgbouncer/pgbouncer.ini'])
    .withCopyContentToContainer([
      { content: PGBOUNCER_INI, target: '/etc/pgbouncer/pgbouncer.ini' },
      { content: PGBOUNCER_USERLIST, target: '/etc/pgbouncer/userlist.txt' },
    ])
    .start();

  // The real pool factory, with a client-side pool wider than the pooler's single
  // server connection: four clients compete for one server connection.
  const pooledUrl = `postgres://pm_app:pm_app_dev@${pooler.getHost()}:${String(pooler.getMappedPort(POOLER_PORT))}/${DATABASE_NAME}`;
  pooled = new Database(
    createPool(
      {
        url: pooledUrl,
        poolMax: CLIENT_POOL_MAX,
        connectTimeoutMs: TIMEOUT_MS,
        statementTimeoutMs: TIMEOUT_MS,
      },
      onIdleClientError,
    ),
    TIMEOUT_MS,
  );
  shortTimeout = new Database(
    createPool(
      {
        url: pooledUrl,
        poolMax: 1,
        connectTimeoutMs: TIMEOUT_MS,
        statementTimeoutMs: SHORT_STATEMENT_TIMEOUT_MS,
      },
      onIdleClientError,
    ),
    SHORT_STATEMENT_TIMEOUT_MS,
  );
});

afterAll(async () => {
  beginContainerShutdown();
  await pooled.onApplicationShutdown();
  await shortTimeout.onApplicationShutdown();
  await ownerPool.end();
  await adminPool.end();
  await pooler.stop();
  await postgres.stop();
  await network.stop();
});

const backendPid = sql`select pg_backend_pid() as pid`;

/** Server connection id seen from inside a transaction. */
async function pidIn(transaction: { execute: Database['client']['execute'] }): Promise<number> {
  const result = await transaction.execute(backendPid);
  return Number((result.rows[0] as { pid: number | string }).pid);
}

const projectNames = (rows: { name: string }[]): string[] => rows.map((row) => row.name).sort();

describe('the test setup is not vacuous', () => {
  it('serves every client from ONE server connection (transaction pooling is in effect)', async () => {
    const pids = await Promise.all(
      Array.from({ length: CONCURRENT_QUERIES }, () => pooled.client.execute(backendPid)),
    );

    const distinct = new Set(pids.map((result) => (result.rows[0] as { pid: number }).pid));
    expect(distinct.size).toBe(1);
  });

  it('connects as the restricted runtime role', async () => {
    const result = await pooled.client.execute(
      sql`select current_user as role, rolsuper, rolbypassrls from pg_roles where rolname = current_user`,
    );

    expect(result.rows).toEqual([{ role: 'pm_app', rolsuper: false, rolbypassrls: false }]);
  });
});

describe('tenant isolation through PgBouncer in transaction mode', () => {
  it('interleaved tenant transactions never see each other, on a shared server connection', async () => {
    const seen: { tenant: string; names: string[]; pid: number }[] = [];
    const run = (tenant: string) =>
      pooled.withTenant(tenant, async (tx) => {
        // Hold the transaction open briefly so the other tenant's transaction queues behind it
        // and takes over the very same server connection the moment this one commits.
        await tx.execute(sql`select pg_sleep(0.01)`);
        const rows = await tx.select().from(projects);
        seen.push({ tenant, names: projectNames(rows), pid: await pidIn(tx) });
      });

    const expectedNames = (tenant: string): string[] =>
      tenant === TENANT_A ? ['A / Tower 1', 'A / Tower 2'] : ['B / Villa'];
    // Rounds run one after another; inside a round, four transactions compete at once.
    await Array.from({ length: ROUNDS }).reduce<Promise<void>>(async (previous) => {
      await previous;
      await Promise.all(
        Array.from({ length: TRANSACTIONS_PER_ROUND }, (_, index) =>
          run(index % 2 === 0 ? TENANT_A : TENANT_B),
        ),
      );
    }, Promise.resolve());

    expect(seen).toHaveLength(ROUNDS * TRANSACTIONS_PER_ROUND);
    expect(seen.map((entry) => entry.names)).toEqual(
      seen.map((entry) => expectedNames(entry.tenant)),
    );
    expect(new Set(seen.map((entry) => entry.pid)).size).toBe(1);
  });

  it('a query with no tenant context right after a tenant transaction sees no rows, on the same server connection', async () => {
    const tenantPid = await pooled.withTenant(TENANT_A, async (tx) => {
      const rows = await tx.select().from(projects);
      expect(rows.length).toBeGreaterThan(0);
      return pidIn(tx);
    });

    const bare = await pooled.client.execute(backendPid);
    const rows = await pooled.client.select().from(projects);

    expect((bare.rows[0] as { pid: number }).pid).toBe(tenantPid);
    expect(rows).toEqual([]);
  });

  it('the tenant setting is gone after commit and after rollback', async () => {
    await pooled.withTenant(TENANT_A, (tx) => tx.select().from(projects));
    await expect(
      pooled.withTenant(TENANT_B, async (tx) => {
        await tx.select().from(projects);
        throw new Error('force a rollback');
      }),
    ).rejects.toThrow('force a rollback');

    const setting = await pooled.client.execute(
      sql`select nullif(current_setting('app.tenant_id', true), '') as tenant`,
    );

    expect(setting.rows).toEqual([{ tenant: null }]);
  });

  it('refuses a cross-tenant write through the pooler', async () => {
    const attempt = pooled.withTenant(TENANT_A, (tx) =>
      tx.insert(projects).values({ tenantId: TENANT_B, name: 'Smuggled' }),
    );

    await expect(attempt).rejects.toSatisfy((error: unknown) =>
      String((error as { cause?: unknown }).cause)
        .toLowerCase()
        .includes('row-level security'),
    );
    const survivors = await pooled.withTenant(TENANT_B, (tx) => tx.select().from(projects));
    expect(projectNames(survivors)).toEqual(['B / Villa']);
  });

  it('cannot read another tenant row even when asking for it by id', async () => {
    const [aProject] = await pooled.withTenant(TENANT_A, (tx) =>
      tx.select().from(projects).limit(1),
    );

    const rows = await pooled.withTenant(TENANT_B, (tx) =>
      tx
        .select()
        .from(projects)
        .where(eq(projects.id, aProject?.id ?? '')),
    );

    expect(aProject).toBeDefined();
    expect(rows).toEqual([]);
  });
});

describe('why the tenant is bound with a transaction-local setting', () => {
  it('control: a SESSION-level setting leaks to the next client through the pooler', async () => {
    // This is exactly the bug `withTenant` avoids. If this control ever stops leaking, the
    // tests above no longer prove anything and the setup must be fixed.
    try {
      await pooled.client.execute(sql`select set_config('app.tenant_id', ${TENANT_A}, false)`);

      const leaked = await pooled.client.select().from(projects);

      expect(projectNames(leaked)).toEqual(['A / Tower 1', 'A / Tower 2']);
    } finally {
      await pooled.client.execute(sql`select set_config('app.tenant_id', '', false)`);
    }
    expect(await pooled.client.select().from(projects)).toEqual([]);
  });
});

describe('statement timeout through PgBouncer in transaction mode', () => {
  it('cancels a statement that outlives the timeout, on the server', async () => {
    const started = Date.now();

    const attempt = shortTimeout.withTenant(TENANT_A, (tx) =>
      tx.execute(sql`select pg_sleep(${SLEEP_SECONDS})`),
    );

    await expect(attempt).rejects.toSatisfy((error: unknown) =>
      String((error as { cause?: unknown }).cause).includes('statement timeout'),
    );
    expect(Date.now() - started).toBeLessThan(SLEEP_SECONDS * 1_000 - 1_000);
  });

  it('applies to that transaction only: the next one on the shared connection is not bounded by it', async () => {
    await shortTimeout.withTenant(TENANT_A, (tx) => tx.select().from(projects));

    const bare = await shortTimeout.client.execute(sql`show statement_timeout`);

    expect(bare.rows).not.toEqual([
      { statement_timeout: `${String(SHORT_STATEMENT_TIMEOUT_MS)}ms` },
    ]);
  });
});
