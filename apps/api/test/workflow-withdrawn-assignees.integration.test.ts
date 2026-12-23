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
 * `workflow_withdrawn_step_assignees` (R10): who held a step that a withdrawal closed, for the
 * notification planner, which binds the project but no organisation.
 */
const TEMPLATE = 'wf.withdrawn';
const gateway = new WorkItemGateway();
const project: RequestScope = { tenantId: IDS.tenantA, projectId: IDS.projectA1 };

let postgres: WorkflowPostgres;
let harness: Harness;
let stepId: string;

const heldUnder = (scope: RequestScope, id: string = stepId) =>
  harness.database.withScope(scope, (tx) => gateway.withdrawnAssignees(tx, id));

const closeItems = () =>
  inScope(harness, actor.reviewer, (tx) =>
    tx.execute(sql`select workflow_work_item_close(${stepId}::uuid, 'cancelled')`),
  );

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

describe('workflow_withdrawn_step_assignees', () => {
  it('names nobody while the step is open', async () => {
    expect(await heldUnder(project)).toEqual([]);
  });

  it('names who held the step once its items are cancelled', async () => {
    await closeItems();

    expect(await heldUnder(project)).toEqual([
      { userId: IDS.userReviewer, organisationId: IDS.orgConsultant },
    ]);
  });

  it.each([
    ['no project', { tenantId: IDS.tenantA }],
    ['another project', { tenantId: IDS.tenantA, projectId: IDS.projectA2 }],
    ['another tenant', { tenantId: IDS.tenantB, projectId: IDS.projectA1 }],
  ])('returns nothing with %s bound', async (_case, scope) => {
    expect(await heldUnder(scope)).toEqual([]);
  });

  it('runs for the application role only, as its NOLOGIN owner', async () => {
    const { rows } = await postgres.adminPool.query(
      `select r.rolname as owner, p.prosecdef as definer, r.rolcanlogin as login,
              has_function_privilege('pm_relay', p.oid, 'execute') as public_may,
              has_function_privilege('pm_app', p.oid, 'execute') as app_may
         from pg_proc p join pg_roles r on r.oid = p.proowner
        where p.proname = 'workflow_withdrawn_step_assignees'`,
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

  it('leaves out somebody taken off the step before the others were', async () => {
    // As a reassignment leaves it: one item cancelled earlier than the one the withdrawal closed.
    await postgres.adminPool.query(
      `insert into work_item (tenant_id, project_id, owner_org_id, owner_user_id, instance_class,
         instance_id, step_id, step_key, record_type, record_id, status, closed_at)
       select tenant_id, project_id, owner_org_id, $2, instance_class, instance_id, step_id,
              step_key, record_type, record_id, 'cancelled', closed_at - interval '1 hour'
         from work_item where step_id = $1`,
      [stepId, IDS.userAuthor],
    );

    expect((await heldUnder(project)).map(({ userId }) => userId)).toEqual([IDS.userReviewer]);
  });
});
