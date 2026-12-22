import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import { WorkItemGateway } from '../src/modules/platform/workflow/index.js';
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
 * `workflow_step_assignees` (R10): who holds an open step, for a caller that binds the project but
 * no organisation, such as the notification planner. Work items are private to each assignee's
 * organisation, so no other path reads them across organisations.
 */
const TEMPLATE = 'wf.assignees';
const gateway = new WorkItemGateway();
const project: RequestScope = { tenantId: IDS.tenantA, projectId: IDS.projectA1 };

let postgres: WorkflowPostgres;
let harness: Harness;
let stepId: string;

const assigneesUnder = (scope: RequestScope, id: string = stepId) =>
  harness.database.withScope(scope, (tx) => gateway.openAssignees(tx, id));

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
  stepId = state.steps[0]?.id ?? '';
});

afterAll(async () => {
  await postgres.stop();
});

describe('workflow_step_assignees', () => {
  it('returns the user and organisation of each open item of the step', async () => {
    expect(await assigneesUnder(project)).toEqual([
      { userId: IDS.userReviewer, organisationId: IDS.orgConsultant },
    ]);
  });

  it.each([
    ['no project', { tenantId: IDS.tenantA }],
    ['another project', { tenantId: IDS.tenantA, projectId: IDS.projectA2 }],
    ['another tenant', { tenantId: IDS.tenantB, projectId: IDS.projectA1 }],
  ])('returns nothing with %s bound', async (_case, scope) => {
    expect(await assigneesUnder(scope)).toEqual([]);
  });

  it('returns nothing for an unknown step', async () => {
    expect(await assigneesUnder(project, randomUUID())).toEqual([]);
  });

  it('runs for the application role only, as its NOLOGIN owner', async () => {
    const { rows } = await postgres.adminPool.query<{
      owner: string;
      definer: boolean;
      login: boolean;
      public_may: boolean;
      app_may: boolean;
    }>(
      `select r.rolname as owner, p.prosecdef as definer, r.rolcanlogin as login,
              has_function_privilege('pm_relay', p.oid, 'execute') as public_may,
              has_function_privilege('pm_app', p.oid, 'execute') as app_may
         from pg_proc p join pg_roles r on r.oid = p.proowner
        where p.proname = 'workflow_step_assignees'`,
    );
    expect(rows).toEqual([
      {
        owner: 'pm_workflow_definer',
        definer: true,
        login: false,
        public_may: false,
        app_may: true,
      },
    ]);
  });

  it('would leak another project without the project filter in its body', async () => {
    const client = await postgres.adminPool.connect();
    try {
      await client.query('begin');
      const { rows } = await client.query<{ body: string }>(
        `select pg_get_functiondef('workflow_step_assignees(uuid)'::regprocedure) as body`,
      );
      const original = rows[0]?.body ?? '';
      const mutated = original.replace(/AND w\.project_id = [^\n]+\n/, '');
      expect(mutated).not.toBe(original);
      await client.query(mutated);
      // The definer's own policy is the second lock, so it goes too.
      await client.query('alter policy definer_scope on work_item using (true)');
      await client.query('set local role pm_app');
      await client.query(
        `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true)`,
        [IDS.tenantA, IDS.projectA2],
      );
      const leaked = await client.query('select * from workflow_step_assignees($1)', [stepId]);
      expect(leaked.rows).toHaveLength(1);
    } finally {
      await client.query('rollback');
      client.release();
    }
  });

  it('is empty once the step is decided', async () => {
    await inScope(harness, actor.reviewer, (tx) =>
      tx.execute(sql`select workflow_work_item_close(${stepId}::uuid, 'closed')`),
    );
    expect(await assigneesUnder(project)).toEqual([]);
  });
});
