/**
 * P-TIMERTYPE: the record type of the timers that exist already is taken from their instance, for
 * every tenant, although the migration owner has none.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool } from '../src/platform/database/create-pool.js';
import { Database } from '../src/platform/database/database.js';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';
import { databaseUpTo, type PartlyMigrated } from './support/migrate-up-to.js';
import { migrationUnit } from './support/migration-stepping.js';
import { createHarness, IDS, joinContract, seedWorld } from './support/workflow-harness.js';
import type { WorkflowPostgres } from './support/workflow-postgres.js';
import { instanceWithTimer, publishSlaTemplate } from './support/workflow-timers.js';

const SCRATCH = mkdtempSync(join(tmpdir(), 'timer-type-'));
const DATABASE = 'timer_type_upgrade';

let server: PostgresFixture;
let upgrade: PartlyMigrated;
let database: Database;

const timersByTenant = async () =>
  (
    await upgrade.admin.query<{ tenant_id: string; timer: string; record_type: string }>(
      `select tenant_id, 'wsh' as timer, record_type from workflow_timer
       union all
       select tenant_id, 'con', record_type from con_workflow_timer
       order by 1, 2`,
    )
  ).rows;

const triggers = async () =>
  (
    await upgrade.admin.query<{ name: string; enabled: string }>(
      `select tgname as name, tgenabled as enabled from pg_trigger
        where tgname like '%workflow_timer_parent_open' order by 1`,
    )
  ).rows;

/** A copy of every row of a table under tenant B, written as an older release left it. */
async function copyToTenantB(table: string, ids: Record<string, string>): Promise<void> {
  const client = await upgrade.admin.connect();
  try {
    await client.query('begin');
    await client.query(`set local session_replication_role = replica`);
    await client.query(
      `insert into ${table}
       select (jsonb_populate_record(null::${table},
                 to_jsonb(source) || $1::jsonb
                   || jsonb_build_object('id', md5(source.id::text)::uuid)
                   || case when to_jsonb(source) ? 'instance_id'
                        then jsonb_build_object('instance_id', md5(to_jsonb(source) ->> 'instance_id')::uuid)
                        else '{}'::jsonb end
                   || case when to_jsonb(source) ? 'step_id'
                        then jsonb_build_object('step_id', md5(to_jsonb(source) ->> 'step_id')::uuid)
                        else '{}'::jsonb end)).*
         from ${table} source`,
      [JSON.stringify(ids)],
    );
    await client.query('commit');
  } finally {
    client.release();
  }
}

beforeAll(async () => {
  server = await startPostgres();
  upgrade = await databaseUpTo(
    server,
    SCRATCH,
    DATABASE,
    migrationUnit('P-TIMERTYPE').stopBefore - 1,
  );
  const url = new URL(server.urlFor('pm_app'));
  url.pathname = `/${DATABASE}`;
  database = new Database(
    createPool(
      { url: url.href, poolMax: 2, connectTimeoutMs: 5_000, statementTimeoutMs: 10_000 },
      (error) => {
        throw error;
      },
    ),
    10_000,
  );
  const postgres = {
    adminPool: upgrade.admin,
    createAppDatabase: () => database,
  } as unknown as WorkflowPostgres;
  // Two tenants in one database, as on a shared demo.
  await upgrade.admin.query('update installation set multiple_tenants_allowed = true');
  await seedWorld(postgres);
  const harness = createHarness(postgres);
  // The engine that seeds this old schema is today's, and it reads columns later slices added.
  await upgrade.admin.query(
    'alter table workflow_template_version add column scope_project_id uuid',
  );
  const stepTables = ['workflow_step', 'con_workflow_step'];
  for (const table of stepTables) {
    await upgrade.admin.query(
      `alter table ${table} add column awaiting_since timestamptz,
         add column remaining_business_ms bigint, add column clarifications jsonb`,
    );
  }
  // No delegations exist in an old release; the engine asks for them at every step it opens.
  await upgrade.admin.query(
    `create function workflow_delegations_in_force(uuid, date)
       returns table (delegator_user_id uuid, delegate_user_id uuid, template_key text)
       language sql as 'select null::uuid, null::uuid, null::text where false'`,
  );
  await publishSlaTemplate(harness);
  await instanceWithTimer(postgres, harness, 'wsh', randomUUID());
  const conRecord = randomUUID();
  harness.module.register(conRecord, { recordClass: 'con', contractId: IDS.contract });
  await joinContract(postgres, IDS.participantContractor);
  await instanceWithTimer(postgres, harness, 'con', conRecord);
  await upgrade.admin.query('drop function workflow_delegations_in_force(uuid, date)');
  await upgrade.admin.query('alter table workflow_template_version drop column scope_project_id');
  for (const table of stepTables) {
    await upgrade.admin.query(
      `alter table ${table} drop column awaiting_since, drop column remaining_business_ms,
         drop column clarifications`,
    );
  }
  const tenantB = { tenant_id: IDS.tenantB, project_id: IDS.projectB1 };
  for (const table of [
    'workflow_instance',
    'con_workflow_instance',
    'workflow_step',
    'con_workflow_step',
    'workflow_timer',
    'con_workflow_timer',
  ]) {
    await copyToTenantB(table, tenantB);
  }
  // A timer of a closed step stays as it is: the guard of open instances must not refuse the fill.
  await upgrade.admin.query(
    `update workflow_timer set status = 'cancelled' where tenant_id = '${IDS.tenantA}'`,
  );
  await upgrade.admin.query(
    `update workflow_instance set status = 'closed', close_outcome = 'approved' where tenant_id = '${IDS.tenantA}'`,
  );
});

afterAll(async () => {
  await database.onApplicationShutdown();
  await upgrade.close();
  await server.stop();
  rmSync(SCRATCH, { recursive: true });
});

describe('the upgrade that gives timers their record type', () => {
  it('fills the rows of every tenant and leaves the guards as they were', async () => {
    const before = await triggers();

    await upgrade.finish();

    await expect(timersByTenant()).resolves.toEqual(
      [IDS.tenantA, IDS.tenantB].flatMap((tenant_id) => [
        { tenant_id, timer: 'con', record_type: 'submittal' },
        { tenant_id, timer: 'wsh', record_type: 'submittal' },
      ]),
    );
    await expect(triggers()).resolves.toEqual(before);
    const forced = await upgrade.admin.query(
      `select relname from pg_class
        where relname in ('workflow_timer', 'con_workflow_timer', 'workflow_instance',
                          'con_workflow_instance')
          and not relforcerowsecurity`,
    );
    expect(forced.rows).toEqual([]);
  });
});
