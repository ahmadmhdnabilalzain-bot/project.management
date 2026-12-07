import { workflowClosedV1 } from '@pm/contracts';
import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool } from '../../src/platform/database/create-pool.js';
import { Database } from '../../src/platform/database/database.js';
import { projects, tenants } from '../../src/platform/database/schema/index.js';
import { runWithRequestContext } from '../../src/platform/context/request-context.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { findRlsViolations } from '../support/rls-fitness.js';
import { RLS_POLICY_ALLOWLIST } from '../support/rls-policy-allowlist.js';
import { type PostgresFixture, startPostgres } from '../support/infrastructure.js';

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

let postgres: PostgresFixture;
let database: Database;
let relayPool: pg.Pool;
const outbox = new Outbox();

const payload = (cycle = 1) => ({
  workflow_instance_id: '33333333-3333-4333-8333-333333333333',
  record_ref: { type: 'submittal', id: '44444444-4444-4444-8444-444444444444' },
  template_key: '02.submittal_review',
  outcome: 'approved' as const,
  cycle,
});

let versionCounter = 0;
const emitOne = (tx: Parameters<Outbox['emit']>[0], aggregateId = crypto.randomUUID()) => {
  versionCounter += 1;
  return outbox.emit(tx, workflowClosedV1, {
    aggregateId,
    aggregateVersion: versionCounter,
    payload: payload(),
    actor: { type: 'system' },
  });
};

/** Drizzle wraps driver errors in a DrizzleQueryError; the Postgres message is its `cause`. */
async function failureMessage(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt;
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    return cause instanceof Error ? cause.message : String(error);
  }
  throw new Error('expected the statement to fail');
}

const outboxCount = async (tenantId?: string): Promise<number> => {
  const { rows } = await postgres.adminPool.query<{ count: string }>(
    `select count(*) from outbox_event where ($1::uuid is null or tenant_id = $1::uuid)`,
    [tenantId ?? null],
  );
  return Number(rows[0]?.count);
};

beforeAll(async () => {
  postgres = await startPostgres();
  const admin = drizzle(postgres.adminPool);
  await admin.insert(tenants).values([
    { id: TENANT_A, name: 'Tenant A' },
    { id: TENANT_B, name: 'Tenant B' },
  ]);
  const poolSettings = { poolMax: 2, connectTimeoutMs: 5_000, statementTimeoutMs: 10_000 };
  const onError = (error: Error): void => {
    throw error;
  };
  database = new Database(createPool({ url: postgres.urlFor('pm_app'), ...poolSettings }, onError));
  relayPool = createPool({ url: postgres.urlFor('pm_relay'), ...poolSettings }, onError);
});

afterAll(async () => {
  await database.onApplicationShutdown();
  await relayPool.end();
  await postgres.stop();
});

describe('emit is atomic with the business change (ET-01)', () => {
  it('commits the event together with the change', async () => {
    const before = await outboxCount(TENANT_A);

    const eventId = await runWithRequestContext({ requestId: 'req-commit' }, () =>
      database.withTenant(TENANT_A, async (tx) => {
        await tx.insert(projects).values({ tenantId: TENANT_A, name: 'Committed' });
        return emitOne(tx);
      }),
    );

    expect(await outboxCount(TENANT_A)).toBe(before + 1);
    const { rows } = await postgres.adminPool.query<{
      tenant_id: string;
      correlation_id: string;
      event_type: string;
      published_at: Date | null;
    }>(
      'select tenant_id, correlation_id, event_type, published_at from outbox_event where id = $1',
      [eventId],
    );
    expect(rows).toEqual([
      {
        tenant_id: TENANT_A,
        correlation_id: 'req-commit',
        event_type: 'workflow.closed.v1',
        published_at: null,
      },
    ]);
  });

  it('rolls the event back with the change: a failed transaction emits nothing', async () => {
    const before = await outboxCount();
    const projectsBefore = await postgres.adminPool.query('select 1 from projects');

    const attempt = database.withTenant(TENANT_A, async (tx) => {
      await tx.insert(projects).values({ tenantId: TENANT_A, name: 'Rolled back' });
      await emitOne(tx);
      throw new Error('business rule failed after emit');
    });

    await expect(attempt).rejects.toThrow('business rule failed after emit');
    expect(await outboxCount()).toBe(before);
    const projectsAfter = await postgres.adminPool.query('select 1 from projects');
    expect(projectsAfter.rowCount).toBe(projectsBefore.rowCount);
  });

  it('refuses to emit outside a tenant transaction and writes nothing', async () => {
    const before = await outboxCount();

    const attempt = database.client.transaction((tx) => emitOne(tx));

    await expect(attempt).rejects.toThrow('OUTBOX_OUTSIDE_TENANT_TRANSACTION');
    expect(await outboxCount()).toBe(before);
  });

  it('refuses a second event of the same type for the same change', async () => {
    const aggregateId = crypto.randomUUID();
    const attempt = database.withTenant(TENANT_A, (tx) =>
      outbox
        .emit(tx, workflowClosedV1, {
          aggregateId,
          aggregateVersion: 1,
          payload: payload(),
          actor: { type: 'system' },
        })
        .then(() =>
          outbox.emit(tx, workflowClosedV1, {
            aggregateId,
            aggregateVersion: 1,
            payload: payload(2),
            actor: { type: 'system' },
          }),
        ),
    );

    expect(await failureMessage(attempt)).toMatch(/outbox_event_one_per_change/);
  });
});

describe('outbox_event project reference stays inside the tenant', () => {
  it('refuses an event under tenant A that names a tenant B project, and writes no row', async () => {
    const { rows } = await postgres.adminPool.query<{ id: string }>(
      `insert into projects (tenant_id, name) values ($1, 'B / Foreign') returning id`,
      [TENANT_B],
    );
    const foreignProjectId = rows[0]?.id ?? '';
    const before = await outboxCount();

    const attempt = database.withTenant(TENANT_A, (tx) =>
      outbox.emit(tx, workflowClosedV1, {
        aggregateId: crypto.randomUUID(),
        aggregateVersion: 1,
        payload: payload(),
        actor: { type: 'system' },
        projectId: foreignProjectId,
      }),
    );

    expect(await failureMessage(attempt)).toMatch(/outbox_event_tenant_project_fk/);
    expect(await outboxCount()).toBe(before);
  });

  it('accepts a project of the same tenant', async () => {
    const { rows } = await postgres.adminPool.query<{ id: string }>(
      `insert into projects (tenant_id, name) values ($1, 'A / Own') returning id`,
      [TENANT_A],
    );

    await expect(
      database.withTenant(TENANT_A, (tx) =>
        outbox.emit(tx, workflowClosedV1, {
          aggregateId: crypto.randomUUID(),
          aggregateVersion: 1,
          payload: payload(),
          actor: { type: 'system' },
          projectId: rows[0]?.id ?? '',
        }),
      ),
    ).resolves.toBeTypeOf('string');
  });
});

describe('outbox_event access with the real roles (ET-02, ET-03)', () => {
  it('pm_app cannot insert a row for another tenant', async () => {
    const attempt = database.withTenant(TENANT_A, (tx) =>
      tx.execute(
        `insert into outbox_event (tenant_id, event_type, aggregate_type, aggregate_id, aggregate_version, payload, actor_type, occurred_at, correlation_id)
         values ('${TENANT_B}', 'x.y.v1', 'x', gen_random_uuid(), 1, '{}', 'system', now(), 'c')`,
      ),
    );

    expect(await failureMessage(attempt)).toMatch(/row-level security/i);
  });

  it.each([
    ['select * from outbox_event', 'SELECT'],
    ['update outbox_event set published_at = now() where tenant_id is not null', 'UPDATE'],
    ['delete from outbox_event where tenant_id is not null', 'DELETE'],
  ])('pm_app cannot %s (no %s privilege)', async (statement) => {
    const attempt = database.withTenant(TENANT_A, (tx) => tx.execute(statement));

    expect(await failureMessage(attempt)).toMatch(/permission denied/i);
  });

  it('pm_app cannot read another tenant inbox rows and sees only its own', async () => {
    await postgres.adminPool.query(
      `insert into inbox_event (consumer, event_id, tenant_id, aggregate_type, aggregate_id, aggregate_version, outcome)
       values ('c', gen_random_uuid(), $1, 'x', gen_random_uuid(), 1, 'applied'),
              ('c', gen_random_uuid(), $2, 'x', gen_random_uuid(), 1, 'applied')`,
      [TENANT_A, TENANT_B],
    );

    const visible = await database.withTenant(TENANT_A, (tx) =>
      tx.execute<{ tenant_id: string }>('select tenant_id from inbox_event'),
    );
    const refused = database.withTenant(TENANT_A, (tx) =>
      tx.execute(
        `insert into inbox_event (consumer, event_id, tenant_id, aggregate_type, aggregate_id, aggregate_version, outcome)
         values ('c', gen_random_uuid(), '${TENANT_B}', 'x', gen_random_uuid(), 1, 'applied')`,
      ),
    );

    expect(visible.rows.map((row) => row.tenant_id)).toEqual([TENANT_A]);
    expect(await failureMessage(refused)).toMatch(/row-level security/i);
  });

  it('pm_relay holds privileges on outbox_event only, and cannot insert or delete', async () => {
    const tables = await postgres.adminPool.query<{ table_name: string; privilege_type: string }>(
      `select table_name, privilege_type from information_schema.role_table_grants
        where grantee = 'pm_relay' and table_schema = 'public' order by 1, 2`,
    );
    const columns = await postgres.adminPool.query<{ column_name: string }>(
      `select column_name from information_schema.column_privileges
        where grantee = 'pm_relay' and table_name = 'outbox_event' and privilege_type = 'UPDATE'
        order by 1`,
    );

    expect(tables.rows).toEqual([{ table_name: 'outbox_event', privilege_type: 'SELECT' }]);
    expect(columns.rows.map((row) => row.column_name)).toEqual([
      'claim_count',
      'claim_expires_at',
      'claimed_by',
      'published_at',
      'quarantined_at',
    ]);
    await expect(relayPool.query('delete from outbox_event')).rejects.toThrow(/permission denied/i);
    await expect(
      relayPool.query(
        `insert into outbox_event (tenant_id, event_type, aggregate_type, aggregate_id, aggregate_version, payload, actor_type, occurred_at, correlation_id)
         values ('${TENANT_A}', 'x.y.v1', 'x', gen_random_uuid(), 1, '{}', 'system', now(), 'c')`,
      ),
    ).rejects.toThrow(/permission denied/i);
    await expect(relayPool.query('update outbox_event set payload = $1', ['{}'])).rejects.toThrow(
      /permission denied/i,
    );
    await expect(relayPool.query('select * from projects')).rejects.toThrow(/permission denied/i);
    await expect(relayPool.query('select * from inbox_event')).rejects.toThrow(
      /permission denied/i,
    );
  });

  it('pm_relay sees every tenant row, and can set only its lease columns', async () => {
    const { rows } = await relayPool.query<{ tenant_id: string }>(
      'select distinct tenant_id from outbox_event',
    );
    const updated = await relayPool.query(
      `update outbox_event set claimed_by = 'probe' where id = (select id from outbox_event limit 1) returning id`,
    );
    await relayPool.query(`update outbox_event set claimed_by = null where claimed_by = 'probe'`);

    expect(rows.map((row) => row.tenant_id)).toContain(TENANT_A);
    expect(updated.rowCount).toBe(1);
  });
});

describe('table constraints', () => {
  const insertRaw = (overrides: Record<string, string>) => {
    const row: Record<string, string> = {
      event_type: "'x.y.v1'",
      aggregate_type: "'x'",
      aggregate_version: '1',
      payload: "'{}'",
      actor_type: "'system'",
      correlation_id: "'c'",
      ...overrides,
    };
    return postgres.adminPool.query(
      `insert into outbox_event (tenant_id, aggregate_id, occurred_at, ${Object.keys(row).join(', ')})
       values ('${TENANT_A}', gen_random_uuid(), now(), ${Object.values(row).join(', ')})`,
    );
  };

  it.each([
    [
      'an event type without a version suffix',
      { event_type: "'workflow.closed'" },
      /event_type_format/,
    ],
    ['an unknown actor type', { actor_type: "'robot'" }, /actor_type/],
    ['an aggregate version of zero', { aggregate_version: '0' }, /version_positive/],
    ['a payload that is not an object', { payload: "'[]'" }, /payload_is_object/],
    ['an empty correlation id', { correlation_id: "''" }, /correlation_len/],
  ])('rejects %s', async (_label, overrides, message) => {
    await expect(insertRaw(overrides)).rejects.toThrow(message);
  });
});

describe('row-level security fitness function on the event tables', () => {
  it('passes with the reviewed relay-policy allowlist', async () => {
    const violations = await findRlsViolations(postgres.adminPool, {
      policyAllowlist: RLS_POLICY_ALLOWLIST,
    });

    expect(violations).toEqual([]);
  });

  it('flags the relay policies without the allowlist, so the exemption is what lets them pass', async () => {
    const violations = await findRlsViolations(postgres.adminPool);

    expect(violations.map((violation) => `${violation.table}.${violation.detail}`)).toEqual([
      expect.stringContaining('public.outbox_event.policy "relay_select" USING'),
      expect.stringContaining('public.outbox_event.policy "relay_update" USING'),
      expect.stringContaining('public.outbox_event.policy "relay_update" WITH CHECK'),
    ]);
  });

  const probeAllowance = {
    'fitness_probe.notes.relay_select': {
      roles: ['pm_relay'],
      command: 'SELECT',
      reason: 'reviewed for pm_relay SELECT only',
    },
  };
  const probePolicy = async (command: string, role: string) => {
    await postgres.adminPool.query(
      `drop schema if exists fitness_probe cascade; create schema fitness_probe;
       create table fitness_probe.notes (id int);
       alter table fitness_probe.notes enable row level security;
       alter table fitness_probe.notes force row level security;
       create policy relay_select on fitness_probe.notes for ${command} to ${role} using (true);`,
    );
    try {
      return await findRlsViolations(postgres.adminPool, {
        schemas: ['fitness_probe'],
        policyAllowlist: probeAllowance,
      });
    } finally {
      await postgres.adminPool.query('drop schema fitness_probe cascade');
    }
  };

  it.each([
    ['the runtime role pm_app', 'select', 'pm_app'],
    ['PUBLIC', 'select', 'public'],
    ['pm_relay with another command', 'delete', 'pm_relay'],
    ['pm_relay plus pm_app', 'select', 'pm_relay, pm_app'],
  ])('does not exempt an allowlisted policy swapped to %s', async (_label, command, role) => {
    expect(await probePolicy(command, role)).toEqual([
      expect.objectContaining({ rule: 'policy-ignores-tenant' }),
    ]);
  });

  it('exempts a policy whose roles and command equal the reviewed entry', async () => {
    expect(await probePolicy('select', 'pm_relay')).toEqual([]);
  });
});
