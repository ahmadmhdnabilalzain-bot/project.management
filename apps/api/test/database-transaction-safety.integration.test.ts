import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { pino } from 'pino';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPool } from '../src/platform/database/create-pool.js';
import { Database } from '../src/platform/database/database.js';
import { projects } from '../src/platform/database/schema/index.js';
import { mapExceptionToProblem } from '../src/platform/http/map-exception.js';
import { sanitizeSerializedError } from '../src/platform/redaction/sensitive-data.js';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';
import { type StallProxy, startStallProxy } from './support/stall-proxy.js';

/**
 * A stalled or killed database connection must never carry one request's transaction into
 * another, exhaust the pool or take the process down. Every test uses a pool of ONE connection,
 * so a connection returned in a bad state is certainly the one the next request gets.
 */

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
/** The pool's client-side read timeout is this plus one second (createPool). */
const STATEMENT_TIMEOUT_MS = 500;
const CONNECT_TIMEOUT_MS = 2_000;

let postgres: PostgresFixture;
let proxy: StallProxy;
let pool: pg.Pool;
let database: Database;
/** Every checked-out or idle client error the pool reported. */
let clientErrors: Error[];

beforeAll(async () => {
  postgres = await startPostgres();
  await postgres.adminPool.query(
    "insert into tenants (id, name) values ($1, 'Tenant A'), ($2, 'Tenant B')",
    [TENANT_A, TENANT_B],
  );
});

afterAll(async () => {
  await postgres.stop();
});

beforeEach(async () => {
  await postgres.adminPool.query('delete from projects');
  const url = new URL(postgres.urlFor('pm_app'));
  proxy = await startStallProxy({ host: url.hostname, port: Number(url.port) });
  url.hostname = '127.0.0.1';
  url.port = String(proxy.port);
  clientErrors = [];
  pool = createPool(
    {
      url: url.toString(),
      poolMax: 1,
      connectTimeoutMs: CONNECT_TIMEOUT_MS,
      statementTimeoutMs: STATEMENT_TIMEOUT_MS,
    },
    (error) => clientErrors.push(error),
  );
  database = new Database(pool, STATEMENT_TIMEOUT_MS);
});

afterEach(async () => {
  proxy.resume();
  // Stop the proxy first: it closes every socket, so a connection a failing test left checked
  // out cannot keep `pool.end()` waiting.
  await proxy.stop();
  if (pool.totalCount === pool.idleCount) {
    await pool.end();
  }
});

const projectNames = async (): Promise<string[]> => {
  const result = await postgres.adminPool.query<{ name: string }>(
    'select name from projects order by name',
  );
  return result.rows.map((row) => row.name);
};

const boundTenant = async (): Promise<string> => {
  const result = await database.client.execute<{ tenant: string | null }>(
    sql`select current_setting('app.tenant_id', true) as tenant`,
  );
  return result.rows[0]?.tenant ?? '';
};

const insertProject = (tenantId: string, name: string): Promise<void> =>
  database.withTenant(tenantId, async (tx) => {
    await tx.insert(projects).values({ tenantId, name });
  });

describe('a statement and the rollback after it both stall', () => {
  it('commits none of the abandoned writes and leaves no tenant bound for the next request', async () => {
    const abandoned = database.withTenant(TENANT_A, async (tx) => {
      await tx.insert(projects).values({ tenantId: TENANT_A, name: 'abandoned' });
      proxy.stall();
      await tx.execute(sql`select 'stalled'`);
    });
    // The caller sees the failure of its own statement, not of the cleanup after it.
    await expect.soft(abandoned).rejects.toMatchObject({ query: "select 'stalled'" });
    proxy.resume();

    expect.soft(await boundTenant()).toBe('');
    await insertProject(TENANT_B, 'next request');

    expect(await projectNames()).toEqual(['next request']);
  });
});

describe('BEGIN stalls', () => {
  it.each([
    ['withTenant', () => database.withTenant(TENANT_A, () => Promise.resolve())],
    ['client.transaction', () => database.client.transaction(() => Promise.resolve())],
  ])('%s fails and leaves the pool fully usable', async (_name, run) => {
    await database.ping(); // connect first, so the stall hits BEGIN and not the connection

    proxy.stall();
    await expect(run()).rejects.toThrow();
    proxy.resume();

    await expect(database.withTenant(TENANT_A, () => Promise.resolve('usable'))).resolves.toBe(
      'usable',
    );
    expect(pool.totalCount).toBe(pool.idleCount);
  });
});

describe('the server kills the connection between two queries of a transaction', () => {
  it('rejects to the caller, reports the error, and the process survives', async () => {
    const ended = new Promise<void>((resolve) => {
      pool.once('connect', (client: pg.PoolClient) => {
        (client as unknown as pg.Client).once('end', () => {
          resolve();
        });
      });
    });

    const attempt = database.withTenant(TENANT_A, async (tx) => {
      const result = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      await postgres.adminPool.query('select pg_terminate_backend($1)', [result.rows[0]?.pid]);
      await ended;
      await tx.execute(sql`select 1`);
    });

    await expect(attempt).rejects.toMatchObject({ query: 'select 1' });
    expect(clientErrors.map((error) => (error as { code?: string }).code)).toContain('57P01');
    await expect(database.withTenant(TENANT_A, () => Promise.resolve('alive'))).resolves.toBe(
      'alive',
    );
  });
});

describe('a transaction whose outcome is not a confirmed commit is never reported as success', () => {
  it('rejects when the callback swallows a read timeout', async () => {
    const attempt = database.withTenant(TENANT_A, async (tx) => {
      await tx.insert(projects).values({ tenantId: TENANT_A, name: 'swallowed timeout' });
      proxy.stall();
      await tx.execute(sql`select 1`).catch(() => undefined);
      proxy.resume();
    });

    // Matches the driver's message in any case, e.g. "Query read timeout"; not "statement timeout".
    await expect(attempt).rejects.toThrow(/read timeout/i);
    await insertProject(TENANT_B, 'next request');
    expect(await projectNames()).toEqual(['next request']);
  });

  it('rejects when the callback swallows a statement error, so PostgreSQL rolled back', async () => {
    const attempt = database.withTenant(TENANT_A, async (tx) => {
      await tx.insert(projects).values({ tenantId: TENANT_A, name: 'aborted' });
      await tx.execute(sql`select 1 / 0`).catch(() => undefined);
    });

    await expect(attempt).rejects.toMatchObject({ name: 'TransactionRolledBackError' });
    expect(await projectNames()).toEqual([]);
    expect(pool.totalCount).toBe(pool.idleCount);
  });

  it('traces the rollback to its statement without exposing the values', async () => {
    const value = 'private-value-of-the-request';
    const error = await database
      .withTenant(TENANT_A, async (tx) => {
        await tx.execute(sql`select ${value}::uuid`).catch(() => undefined);
      })
      .catch((reason: unknown) => reason as Error);

    expect(error).toMatchObject({ query: 'select $1::uuid', cause: { code: '22P02' } });
    const logged = sanitizeSerializedError(pino.stdSerializers.errWithCause(error as Error));
    expect(JSON.stringify(logged)).toContain('select $1::uuid');
    expect(JSON.stringify(logged)).not.toContain(value);
    const response = mapExceptionToProblem(error, { requestId: 'r', instance: '/x' }).problem;
    expect(response.status).toBe(500);
    expect(JSON.stringify(response)).not.toMatch(/select|uuid|private-value/);
  });

  it('rejects when COMMIT gets no answer', async () => {
    const attempt = database.withTenant(TENANT_A, async (tx) => {
      await tx.insert(projects).values({ tenantId: TENANT_A, name: 'unknown outcome' });
      proxy.stall();
    });

    await expect(attempt).rejects.toThrow();
    proxy.resume();
    await expect(database.withTenant(TENANT_A, () => Promise.resolve('usable'))).resolves.toBe(
      'usable',
    );
  });
});

describe('a query issued through a transaction that has ended', () => {
  it('is refused instead of running on a connection another request may hold', async () => {
    let run: (() => Promise<unknown>) | undefined;
    await database.withTenant(TENANT_A, (tx) => {
      run = () => tx.execute(sql`select 1`);
      return Promise.resolve();
    });

    await expect(run?.()).rejects.toMatchObject({
      cause: { name: 'TransactionClosedError' },
    });
  });
});

describe('what already held keeps holding', () => {
  it('commits, rolls back on a thrown error, and supports savepoints', async () => {
    await insertProject(TENANT_A, 'committed');
    await expect(
      database.withTenant(TENANT_A, async (tx) => {
        await tx.insert(projects).values({ tenantId: TENANT_A, name: 'rolled back' });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    await database.withTenant(TENANT_A, async (tx) => {
      await tx
        .transaction(async (savepoint) => {
          await savepoint.insert(projects).values({ tenantId: TENANT_A, name: 'undone' });
          savepoint.rollback();
        })
        .catch(() => undefined);
      await tx.insert(projects).values({ tenantId: TENANT_A, name: 'after savepoint' });
    });

    expect(await projectNames()).toEqual(['after savepoint', 'committed']);
    expect(pool.totalCount).toBe(pool.idleCount);
  });

  it('honours a transaction isolation level', async () => {
    const level = await database.client.transaction(
      async (tx) => {
        const result = await tx.execute<{ level: string }>(
          sql`select current_setting('transaction_isolation') as level`,
        );
        return result.rows[0]?.level;
      },
      { isolationLevel: 'serializable' },
    );

    expect(level).toBe('serializable');
  });
});
