import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tenants } from '../../src/platform/database/schema/index.js';
import { type PostgresFixture, startPostgres } from '../support/infrastructure.js';
import { findRlsViolations, REVIEWED_RLS_OPTIONS } from '../support/rls-fitness.js';

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

let postgres: PostgresFixture;

beforeAll(async () => {
  postgres = await startPostgres();
  await drizzle(postgres.adminPool).insert(tenants).values({ id: TENANT_A, name: 'Tenant A' });
});

afterAll(async () => {
  await postgres.stop();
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
    const violations = await findRlsViolations(postgres.adminPool, REVIEWED_RLS_OPTIONS);

    expect(violations).toEqual([]);
  });

  it('flags the relay policies without the allowlist, so the exemption is what lets them pass', async () => {
    const violations = await findRlsViolations(postgres.adminPool, {
      ...REVIEWED_RLS_OPTIONS,
      policyAllowlist: {},
    });

    // Only the event tables are under test here; other modules' reviewed policies are not.
    const eventViolations = violations.filter(
      (violation) =>
        violation.table === 'public.outbox_event' || violation.table === 'public.inbox_event',
    );
    expect(
      eventViolations.map((violation) => `${violation.table}.${violation.detail}`).sort(),
    ).toEqual([
      expect.stringContaining('public.inbox_event.policy "relay_retention_delete" USING'),
      expect.stringContaining('public.inbox_event.policy "relay_retention_select" USING'),
      expect.stringContaining('public.outbox_event.policy "relay_purge" USING'),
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
      expect.objectContaining({ rule: 'policy-not-tenant-scoped' }),
    ]);
  });

  it('exempts a policy whose roles and command equal the reviewed entry', async () => {
    expect(await probePolicy('select', 'pm_relay')).toEqual([]);
  });
});
