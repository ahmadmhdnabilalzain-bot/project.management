import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { instanceSubmitters } from '../src/modules/platform/notifications/persistence/planner.repository.js';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import type { RequestScope } from '../src/platform/database/scope-transaction.js';
import {
  actor,
  createHarness,
  type Harness,
  IDS,
  inScope,
  publishTemplate,
  seedWorld,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

/**
 * `workflow_instance_submitters` (R10): who sent a record, for a caller that binds the project but
 * no organisation, such as the notification planner. A GRT instance is otherwise readable only by
 * organisations holding a grant on the record.
 */
const TEMPLATE = 'wf.submitters';
const project: RequestScope = { tenantId: IDS.tenantA, projectId: IDS.projectA1 };

let postgres: WorkflowPostgres;
let harness: Harness;
let instanceId: string;

const submittersUnder = (scope: RequestScope, id: string = instanceId) =>
  harness.database.withScope(scope, (tx) => instanceSubmitters(tx, id));

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  await publishTemplate(harness, TEMPLATE, definition(serial(step('review'))));
  harness.candidates.set('review', [actor.reviewer]);
  const { state } = await inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: randomUUID() },
      templateKey: TEMPLATE,
      factsPublic: {},
    }),
  );
  instanceId = state.id;
});

afterAll(async () => {
  await postgres.stop();
});

describe('workflow_instance_submitters', () => {
  it('returns who sent the instance, with their organisation', async () => {
    expect(await submittersUnder(project)).toEqual([
      { userId: actor.author.userId, organisationId: actor.author.organisationId },
    ]);
  });

  it.each([
    ['no project', { tenantId: IDS.tenantA }],
    ['another project', { tenantId: IDS.tenantA, projectId: IDS.projectA2 }],
    ['another tenant', { tenantId: IDS.tenantB, projectId: IDS.projectA1 }],
  ])('returns nothing with %s bound', async (_case, scope) => {
    expect(await submittersUnder(scope)).toEqual([]);
  });

  it('returns nothing for an unknown instance', async () => {
    expect(await submittersUnder(project, randomUUID())).toEqual([]);
  });

  it('runs for the application role only, as its NOLOGIN owner', async () => {
    const { rows } = await postgres.adminPool.query<{
      owner: string;
      definer: boolean;
      login: boolean;
      relay_may: boolean;
      app_may: boolean;
    }>(
      `select r.rolname as owner, p.prosecdef as definer, r.rolcanlogin as login,
              has_function_privilege('pm_relay', p.oid, 'execute') as relay_may,
              has_function_privilege('pm_app', p.oid, 'execute') as app_may
         from pg_proc p join pg_roles r on r.oid = p.proowner
        where p.proname = 'workflow_instance_submitters'`,
    );
    expect(rows).toEqual([
      {
        owner: 'pm_workflow_definer',
        definer: true,
        login: false,
        relay_may: false,
        app_may: true,
      },
    ]);
  });

  it('would leak another project without the project filter in its body', async () => {
    const client = await postgres.adminPool.connect();
    try {
      await client.query('begin');
      const { rows } = await client.query<{ body: string }>(
        `select pg_get_functiondef('workflow_instance_submitters(uuid)'::regprocedure) as body`,
      );
      const original = rows[0]?.body ?? '';
      const mutated = original.replace(/AND [wg]\.project_id = [^\n]+\n/g, '');
      expect(mutated).not.toBe(original);
      await client.query(mutated);
      // The definer's own policies are the second lock, so they go too.
      for (const table of ['workflow_instance', 'grt_workflow_instance']) {
        await client.query(`alter policy submitter_definer_read on ${table} using (true)`);
      }
      // The grant definer's policy on the GRT table is not for this role and stays.
      await client.query('set local role pm_app');
      await client.query(
        `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true)`,
        [IDS.tenantA, IDS.projectA2],
      );
      const leaked = await client.query('select * from workflow_instance_submitters($1)', [
        instanceId,
      ]);
      expect(leaked.rows).toHaveLength(1);
    } finally {
      await client.query('rollback');
      client.release();
    }
  });
});
