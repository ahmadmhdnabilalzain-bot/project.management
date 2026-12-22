import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { auditEvents } from '../src/platform/database/schema/index.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startAuditHarness, failureMessage, type AuditHarness } from './support/audit-harness.js';
import type { Database } from '../src/platform/database/database.js';

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

let harness: AuditHarness;
let ownerPool: pg.Pool;
let adminPool: pg.Pool;
let database: Database;

beforeAll(async () => {
  harness = await startAuditHarness();
  ({ ownerPool, adminPool, database } = harness);
});

afterAll(async () => {
  await harness.stop();
});

const appendEvents = (tenantId: string, count: number) => harness.appendEvents(tenantId, count);

describe('audit log privileges (R-11, AC-25)', () => {
  it('lets the application role insert and read, and refuses update, delete and truncate', async () => {
    await appendEvents(TENANT_A, 1);

    // Each attempt is awaited before the next starts, so no rejection is ever left unhandled.
    const update = await failureMessage(
      database.withTenant(TENANT_A, (tx) =>
        tx.update(auditEvents).set({ action: 'document.reject' }),
      ),
    );
    const remove = await failureMessage(
      database.withTenant(TENANT_A, (tx) => tx.delete(auditEvents)),
    );
    const truncate = await failureMessage(database.client.execute('truncate table audit_event'));

    expect(update).toMatch(/permission denied/i);
    expect(remove).toMatch(/permission denied/i);
    expect(truncate).toMatch(/permission denied/i);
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
