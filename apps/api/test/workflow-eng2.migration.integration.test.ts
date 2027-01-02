/**
 * P-ENG2 on a database that already holds approvals: the rows survive, the clock of an old step
 * keeps running, and the engine of the new release finishes it.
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
import {
  actor,
  createHarness,
  type Harness,
  inScope,
  seedWorld,
} from './support/workflow-harness.js';
import type { WorkflowPostgres } from './support/workflow-postgres.js';
import { instanceWithTimer, publishSlaTemplate } from './support/workflow-timers.js';

const SCRATCH = mkdtempSync(join(tmpdir(), 'eng2-'));
const DATABASE = 'eng2_upgrade';

let server: PostgresFixture;
let upgrade: PartlyMigrated;
let database: Database;
let harness: Harness;
let instanceId: string;

const oldRows = async () =>
  (
    await upgrade.admin.query<{ step: string; status: string; timer: string }>(
      `select s.id as step, s.status, t.status as timer
         from workflow_step s join workflow_timer t on t.step_id = s.id
        where s.instance_id = $1`,
      [instanceId],
    )
  ).rows;

beforeAll(async () => {
  server = await startPostgres();
  upgrade = await databaseUpTo(server, SCRATCH, DATABASE, migrationUnit('P-ENG2').stopBefore - 1);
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
  await upgrade.admin.query('update installation set multiple_tenants_allowed = true');
  await seedWorld(postgres);
  harness = createHarness(postgres);
  // The engine that seeds this old schema is today's, so what this slice adds is lent to it.
  await upgrade.admin.query(
    'alter table workflow_template_version add column scope_project_id uuid',
  );
  await upgrade.admin.query(
    `alter table workflow_step add column awaiting_since timestamptz,
       add column remaining_business_ms bigint, add column clarifications jsonb`,
  );
  await upgrade.admin.query(
    `create function workflow_delegations_in_force(uuid, date)
       returns table (delegator_user_id uuid, delegate_user_id uuid, template_key text)
       language sql as 'select null::uuid, null::uuid, null::text where false'`,
  );
  await publishSlaTemplate(harness);
  instanceId = (await instanceWithTimer(postgres, harness, 'wsh', randomUUID())).snapshot.state.id;
  await upgrade.admin.query('drop function workflow_delegations_in_force(uuid, date)');
  await upgrade.admin.query('alter table workflow_template_version drop column scope_project_id');
  await upgrade.admin.query(
    `alter table workflow_step drop column awaiting_since, drop column remaining_business_ms,
       drop column clarifications`,
  );
});

afterAll(async () => {
  await database.onApplicationShutdown();
  await upgrade.close();
  await server.stop();
  rmSync(SCRATCH, { recursive: true });
});

describe('the upgrade to delegation and clarification', () => {
  it('keeps an approval that was already open, and the new engine finishes it', async () => {
    const before = await oldRows();
    expect(before).toMatchObject([{ status: 'open', timer: 'pending' }]);

    await upgrade.finish();

    await expect(oldRows()).resolves.toEqual(before);
    await inScope(harness, actor.reviewer, (tx) =>
      harness.engine.decide(tx, {
        actor: actor.reviewer,
        instanceId,
        stepId: before[0]?.step ?? '',
        outcome: 'approved',
      }),
    );
    await expect(oldRows()).resolves.toMatchObject([{ status: 'decided', timer: 'cancelled' }]);
    const forced = await upgrade.admin.query(
      `select relname from pg_class
        where relname in ('workflow_step', 'workflow_timer', 'workflow_delegation')
          and not relforcerowsecurity`,
    );
    expect(forced.rows).toEqual([]);
  });
});
