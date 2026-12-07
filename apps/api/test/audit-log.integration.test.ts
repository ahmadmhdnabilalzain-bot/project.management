import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { asc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { verifyChain } from '../src/platform/audit/chain-verifier.js';
import { AUDIT_GENESIS_HASH } from '../src/platform/audit/audit-hash.js';
import { createPool } from '../src/platform/database/create-pool.js';
import { Database } from '../src/platform/database/database.js';
import { auditEvents } from '../src/platform/database/schema/index.js';

/** Keep in sync with infra/docker/docker-compose.yml. */
const POSTGRES_IMAGE = 'postgres:18.7-alpine';
const ROLES_SCRIPT = fileURLToPath(
  new URL('../../../infra/docker/postgres/init/01-roles.sql', import.meta.url),
);
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../drizzle', import.meta.url));

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TENANT_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const TENANT_D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const TENANT_E = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const TENANT_F = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const TENANT_G = '99999999-9999-4999-8999-999999999999';
const CONCURRENT_WRITERS = 50;
const POOL_SIZE = 10;
const TEMPORARY_SEQ = 100;

let container: StartedPostgreSqlContainer;
let ownerPool: pg.Pool;
/** Container superuser: bypasses RLS and can tamper, as a privileged operator could. */
let adminPool: pg.Pool;
let database: Database;
const writer = new AuditWriter();

function urlFor(role: string, password: string): string {
  return `postgres://${role}:${password}@${container.getHost()}:${String(container.getPort())}/${container.getDatabase()}`;
}

beforeAll(async () => {
  container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase('pm')
    .withCopyFilesToContainer([
      { source: ROLES_SCRIPT, target: '/docker-entrypoint-initdb.d/01-roles.sql' },
    ])
    .start();
  ownerPool = new pg.Pool({ connectionString: urlFor('pm_migrator', 'pm_migrator_dev'), max: 2 });
  await migrate(drizzle(ownerPool), { migrationsFolder: MIGRATIONS_FOLDER });
  adminPool = new pg.Pool({ connectionString: container.getConnectionUri(), max: 2 });
  database = new Database(
    createPool(
      {
        url: urlFor('pm_app', 'pm_app_dev'),
        poolMax: POOL_SIZE,
        connectTimeoutMs: 5_000,
        statementTimeoutMs: 20_000,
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

const userEvent = (action = 'document.approve') => ({
  actorType: 'user' as const,
  actorId: randomUUID(),
  action,
  recordType: 'document',
  recordId: randomUUID(),
  ip: '203.0.113.7',
  deviceId: 'dev_01',
  appVersion: '1.4.2',
  before: { status: 'draft' },
  after: { status: 'approved' },
});

function appendEvents(tenantId: string, count: number): Promise<void> {
  return database.withTenant(tenantId, async (tx) => {
    for (let index = 0; index < count; index += 1) {
      await writer.record(tx, userEvent());
    }
  });
}

const verify = (tenantId: string, fromSeq?: number) =>
  database.withTenant(tenantId, (tx) =>
    verifyChain(tx, tenantId, fromSeq === undefined ? {} : { fromSeq }),
  );

describe('audit log privileges (R-11, AC-25)', () => {
  it('lets the application role insert and read, and refuses update, delete and truncate', async () => {
    await appendEvents(TENANT_A, 1);

    const update = database.withTenant(TENANT_A, (tx) =>
      tx.update(auditEvents).set({ action: 'document.reject' }),
    );
    const remove = database.withTenant(TENANT_A, (tx) => tx.delete(auditEvents));
    const truncate = database.client.execute('truncate table audit_event');

    expect(await failureMessage(update)).toMatch(/permission denied/i);
    expect(await failureMessage(remove)).toMatch(/permission denied/i);
    expect(await failureMessage(truncate)).toMatch(/permission denied/i);
    const rows = await database.withTenant(TENANT_A, (tx) => tx.select().from(auditEvents));
    expect(rows).toHaveLength(1);
  });

  it('grants the application role nothing beyond select and insert', async () => {
    const privileges = await adminPool.query<{ privilege_type: string }>(
      `select privilege_type from information_schema.role_table_grants
        where table_name = 'audit_event' and grantee = 'pm_app' order by 1`,
    );

    expect(privileges.rows.map((row) => row.privilege_type)).toEqual(['INSERT', 'SELECT']);
  });
});

describe('append-only triggers (every role)', () => {
  const triggerTenant = randomUUID();

  /** Runs `text` on a session with the tenant bound, so row-level security does not hide the rows. */
  async function asRole(
    pool: pg.Pool,
    text: string,
  ): Promise<{ error: string | undefined; rowCount: number | null }> {
    const client = await pool.connect();
    try {
      await client.query(`select set_config('app.tenant_id', $1, false)`, [triggerTenant]);
      const result = await client.query(text);
      return { error: undefined, rowCount: result.rowCount };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error), rowCount: null };
    } finally {
      client.release();
    }
  }

  beforeAll(async () => {
    await appendEvents(triggerTenant, 2);
  });

  it('refuses update, delete and truncate for a superuser', async () => {
    const update = await asRole(adminPool, `update audit_event set action = 'a.b'`);
    const remove = await asRole(adminPool, 'delete from audit_event');
    const truncate = await asRole(adminPool, 'truncate table audit_event');

    expect(update.error).toMatch(/append-only/);
    expect(remove.error).toMatch(/append-only/);
    expect(truncate.error).toMatch(/append-only/);
  });

  it('leaves every row untouched for the table owner (migrator)', async () => {
    // The owner is subject to row-level security, which has no update or delete policy, so
    // its UPDATE and DELETE match no row. TRUNCATE ignores row policies and hits the trigger.
    const update = await asRole(ownerPool, `update audit_event set action = 'a.b'`);
    const remove = await asRole(ownerPool, 'delete from audit_event');
    const truncate = await asRole(ownerPool, 'truncate table audit_event');

    expect(update).toEqual({ error: undefined, rowCount: 0 });
    expect(remove).toEqual({ error: undefined, rowCount: 0 });
    expect(truncate.error).toMatch(/append-only/);
    const remaining = await adminPool.query(`select 1 from audit_event where tenant_id = $1`, [
      triggerTenant,
    ]);
    expect(remaining.rowCount).toBe(2);
  });

  it('refuses even a superuser who skips triggers for replication', async () => {
    const client = await adminPool.connect();
    try {
      await client.query(`set session_replication_role = replica`);
      await expect(client.query('delete from audit_event')).rejects.toThrow(/append-only/);
    } finally {
      await client.query('reset session_replication_role');
      client.release();
    }
  });
});

describe('audit chain', () => {
  it('starts at seq 1 with the genesis prev_hash and links each event to the previous hash', async () => {
    await appendEvents(TENANT_B, 3);

    const rows = await database.withTenant(TENANT_B, (tx) =>
      tx.select().from(auditEvents).orderBy(asc(auditEvents.seq)),
    );

    expect(rows.map((row) => row.seq)).toEqual([1, 2, 3]);
    expect(rows[0]?.prevHash).toBe(AUDIT_GENESIS_HASH);
    expect(rows[1]?.prevHash).toBe(rows[0]?.hash);
    expect(rows[2]?.prevHash).toBe(rows[1]?.hash);
    expect(await verify(TENANT_B)).toEqual({ ok: true, headSeq: 3, headHash: rows[2]?.hash });
  });

  it('verifies an intact chain when the operator types the tenant id in uppercase', async () => {
    await appendEvents(TENANT_B, 1);
    const upper = TENANT_B.toUpperCase();

    const result = await database.withTenant(TENANT_B, (tx) => verifyChain(tx, upper));

    expect(result).toMatchObject({ ok: true });
  });

  it('verifies across page boundaries with a small page size', async () => {
    await appendEvents(TENANT_G, 7);

    const result = await database.withTenant(TENANT_G, (tx) =>
      verifyChain(tx, TENANT_G, { pageSize: 3 }),
    );

    expect(result).toMatchObject({ ok: true, headSeq: 7 });
  });

  it('keeps one linear chain and a gapless seq under 50 concurrent writers', async () => {
    await Promise.all(Array.from({ length: CONCURRENT_WRITERS }, () => appendEvents(TENANT_C, 1)));

    const rows = await database.withTenant(TENANT_C, (tx) =>
      tx.select({ seq: auditEvents.seq }).from(auditEvents).orderBy(asc(auditEvents.seq)),
    );

    expect(rows.map((row) => row.seq)).toEqual(
      Array.from({ length: CONCURRENT_WRITERS }, (_unused, index) => index + 1),
    );
    const result = await verify(TENANT_C);
    expect(result).toMatchObject({ ok: true, headSeq: CONCURRENT_WRITERS });
  });

  it('keeps two tenants independent and isolated by row-level security', async () => {
    await appendEvents(TENANT_D, 2);
    await appendEvents(TENANT_E, 4);

    const seenByD = await database.withTenant(TENANT_D, (tx) => tx.select().from(auditEvents));
    const seenByE = await database.withTenant(TENANT_E, (tx) => tx.select().from(auditEvents));
    const withoutTenant = await database.client.select().from(auditEvents);

    expect(seenByD.map((row) => row.tenantId)).toEqual([TENANT_D, TENANT_D]);
    expect(seenByE).toHaveLength(4);
    expect(withoutTenant).toEqual([]);
    expect(await verify(TENANT_D)).toMatchObject({ ok: true, headSeq: 2 });
    expect(await verify(TENANT_E)).toMatchObject({ ok: true, headSeq: 4 });
    // The two chains both start from the genesis hash: neither depends on the other.
    expect(seenByD.find((row) => row.seq === 1)?.prevHash).toBe(AUDIT_GENESIS_HASH);
    expect(seenByE.find((row) => row.seq === 1)?.prevHash).toBe(AUDIT_GENESIS_HASH);
  });

  it('refuses to write into another tenant chain', async () => {
    const attempt = database.withTenant(TENANT_D, (tx) =>
      tx.insert(auditEvents).values({
        id: randomUUID(),
        tenantId: TENANT_E,
        seq: 99,
        prevHash: AUDIT_GENESIS_HASH,
        hash: AUDIT_GENESIS_HASH,
        occurredAt: new Date(),
        actorType: 'system',
        action: 'smuggled.event',
      }),
    );

    expect(await failureMessage(attempt)).toMatch(/row-level security/i);
  });

  it('leaves no audit row, and consumes no seq, when the business transaction rolls back', async () => {
    const attempt = database.withTenant(TENANT_F, async (tx) => {
      await writer.record(tx, userEvent());
      throw new Error('business rule failed');
    });
    await expect(attempt).rejects.toThrow('business rule failed');

    const afterRollback = await database.withTenant(TENANT_F, (tx) =>
      tx.select().from(auditEvents),
    );
    expect(afterRollback).toEqual([]);
    const next = await database.withTenant(TENANT_F, (tx) => writer.record(tx, userEvent()));
    expect(next.seq).toBe(1);
  });

  it('fails the caller, and so rolls back the business write, when the audit event is invalid', async () => {
    const attempt = database.withTenant(TENANT_F, (tx) =>
      writer.record(tx, { ...userEvent(), action: 'Not A Code' }),
    );

    await expect(attempt).rejects.toThrow(/malformed/);
  });

  it('canonicalises ids, tenant and IPv6 so the chain verifies from the stored rows', async () => {
    const tenantId = randomUUID();
    const upperActor = randomUUID().toUpperCase();
    const upperRecord = randomUUID().toUpperCase();
    // withTenant binds the tenant exactly as passed: an uppercase id must still hash in lowercase form.
    await database.withTenant(tenantId.toUpperCase(), async (tx) => {
      await writer.record(tx, {
        ...userEvent(),
        actorId: upperActor,
        actingForId: randomUUID().toUpperCase(),
        recordId: upperRecord,
        ip: '2001:0DB8:0000:0000:0000:0000:0000:0001',
      });
      await writer.record(tx, { ...userEvent(), ip: '::FFFF:192.0.2.1' });
    });

    const rows = await database.withTenant(tenantId, (tx) =>
      tx.select().from(auditEvents).orderBy(asc(auditEvents.seq)),
    );

    expect(rows[0]).toMatchObject({
      tenantId,
      actorId: upperActor.toLowerCase(),
      recordId: upperRecord.toLowerCase(),
      ip: '2001:db8::1',
    });
    expect(rows[1]?.ip).toBe('::ffff:c000:201');
    expect(await verify(tenantId)).toMatchObject({ ok: true, headSeq: 2 });
  });

  it('refuses to record without a tenant transaction', async () => {
    const attempt = database.client.transaction((tx) => writer.record(tx, userEvent()));

    await expect(attempt).rejects.toThrow(/withTenant/);
  });
});

/**
 * What a privileged operator (or the retention-purge migration) has to do: disable the
 * append-only trigger, change rows, enable it again, all in one transaction. A plain
 * superuser UPDATE is refused (see the privileges tests).
 */
async function tamper(statements: readonly (readonly [string, unknown[]])[]): Promise<void> {
  const client = await adminPool.connect();
  try {
    await client.query('begin');
    await client.query('alter table audit_event disable trigger audit_event_no_update_delete');
    await statements.reduce(
      (previous, [text, values]) =>
        previous.then(() => client.query(text, values)).then(() => undefined),
      Promise.resolve(),
    );
    await client.query(
      'alter table audit_event enable always trigger audit_event_no_update_delete',
    );
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

describe('tamper detection', () => {
  const tamperTenant = randomUUID();

  it('detects a field changed by a superuser', async () => {
    await appendEvents(tamperTenant, 5);
    expect(await verify(tamperTenant)).toMatchObject({ ok: true, headSeq: 5 });

    await tamper([
      [
        `update audit_event set action = 'document.reject' where tenant_id = $1 and seq = 3`,
        [tamperTenant],
      ],
    ]);

    expect(await verify(tamperTenant)).toEqual({
      ok: false,
      brokenAtSeq: 3,
      reason: 'hash_mismatch',
    });
  });

  it('detects a deleted row as a seq gap, and verifies the intact stretch after it', async () => {
    const tenantId = randomUUID();
    await appendEvents(tenantId, 5);

    await tamper([[`delete from audit_event where tenant_id = $1 and seq = 2`, [tenantId]]]);

    expect(await verify(tenantId)).toEqual({ ok: false, brokenAtSeq: 2, reason: 'seq_gap' });
    // A partial verification starting after the gap still links to its (trusted) predecessor.
    expect(await verify(tenantId, 4)).toMatchObject({ ok: true, headSeq: 5 });
    expect(await verify(tenantId, 3)).toEqual({
      ok: false,
      brokenAtSeq: 2,
      reason: 'missing_predecessor',
    });
  });

  it('detects rows whose contents were swapped', async () => {
    const tenantId = randomUUID();
    await appendEvents(tenantId, 4);
    const rows = await database.withTenant(tenantId, (tx) =>
      tx.select().from(auditEvents).where(eq(auditEvents.tenantId, tenantId)),
    );
    const byseq = new Map(rows.map((row) => [row.seq, row.id]));

    // Swap the seq of rows 2 and 3 through a temporary value (the unique index forbids a direct swap).
    const setSeq = (id: string | undefined, seq: number): readonly [string, unknown[]] => [
      `update audit_event set seq = $2 where id = $1`,
      [id, seq],
    ];
    await tamper([
      setSeq(byseq.get(2), TEMPORARY_SEQ),
      setSeq(byseq.get(3), 2),
      setSeq(byseq.get(2), 3),
    ]);

    expect(await verify(tenantId)).toMatchObject({ ok: false, brokenAtSeq: 2 });
  });
});
