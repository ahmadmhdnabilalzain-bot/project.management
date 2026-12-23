/** An approval that would be stuck is visible, findable and reassignable, on the real database. */
import { randomUUID } from 'node:crypto';
import type { Principal } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ParticipationRepository } from '../src/modules/auth-session/index.js';
import {
  definition,
  group,
  serial,
  step,
} from '../src/modules/platform/workflow/domain/fixtures.js';
import { InstanceRepository, TemplateRepository } from '../src/modules/platform/workflow/index.js';
import { StepReassignService } from '../src/modules/platform/workflow/step-reassign.service.js';
import { findStuckInstances } from '../src/modules/platform/workflow/stuck-instances.js';
import { readProjectStage } from '../src/platform/authz/project-stage-reader.js';
import { createCapturingLogger } from './support/capturing-logger.js';
import {
  actor,
  createHarness,
  type Harness,
  IDS,
  inScope,
  publishTemplate,
  seedWorld,
  stepByKey,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

let postgres: WorkflowPostgres;
let harness: Harness;

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  await publishTemplate(
    harness,
    'wf.makers',
    definition(serial(step('review', { constraints: { actorNot: ['instance.submitter'] } }))),
  );
  await publishTemplate(harness, 'wf.pair', definition([group('all', step('a'), step('b'))]));
});

afterAll(async () => {
  await postgres.stop();
});

const submit = async (templateKey: string) =>
  (
    await inScope(harness, actor.author, (tx) =>
      harness.engine.submit(tx, {
        actor: actor.author,
        record: { type: 'submittal', id: randomUUID() },
        templateKey,
        factsPublic: {},
      }),
    )
  ).state;

const rows = async <T extends object>(query: string, params: unknown[]): Promise<T[]> =>
  (await postgres.adminPool.query<T>(query, params)).rows;

const stuck = (tenantId: string = IDS.tenantA) =>
  harness.database.withTenant(tenantId, findStuckInstances);

describe('work items', () => {
  it('go to no one a maker-checker rule bars', async () => {
    harness.candidates.set('review', [actor.author, actor.reviewer]);
    const state = await submit('wf.makers');
    const items = await rows<{ owner_user_id: string }>(
      `select owner_user_id from work_item where instance_id = $1`,
      [state.id],
    );
    expect(items).toEqual([{ owner_user_id: actor.reviewer.userId }]);
  });
});

describe('a group no one person can be left for', () => {
  it('shows the step as unassignable, with an audit entry', async () => {
    harness.candidates.set('a', [actor.reviewer]);
    harness.candidates.set('b', [actor.reviewer]);
    const state = await submit('wf.pair');
    expect([stepByKey(state, 'a').status, stepByKey(state, 'b').status]).toEqual([
      'open',
      'unassignable',
    ]);
    const audited = await rows(
      `select 1 from audit_event where action = 'workflow.unassignable' and record_id = $1`,
      [state.id],
    );
    expect(audited).toHaveLength(1);
  });
});

describe('the check for stuck approvals', () => {
  it('finds an open approval with no open step, of its own tenant, and changes nothing', async () => {
    harness.candidates.set('a', [actor.reviewer]);
    harness.candidates.set('b', [actor.reviewer2]);
    const healthy = await submit('wf.pair');
    const broken = await submit('wf.pair');
    await rows(`update workflow_step set status = 'skipped' where instance_id = $1`, [broken.id]);

    const found = await stuck();
    expect(found.map((instance) => instance.instanceId)).toContain(broken.id);
    expect(found.map((instance) => instance.instanceId)).not.toContain(healthy.id);
    expect(found.find((instance) => instance.instanceId === broken.id)).toMatchObject({
      instanceClass: 'wsh',
      projectId: IDS.projectA1,
      recordType: 'submittal',
      recordId: broken.recordId,
      unassignableSteps: 0,
    });
    expect(await stuck(IDS.tenantB)).toEqual([]);
    expect(await inScope(harness, actor.reviewer, findStuckInstances)).toEqual([]);
  });
});

describe('an unassignable step that resolves to nobody', () => {
  const lead: Principal = {
    userId: actor.reviewer.userId,
    tenantId: IDS.tenantA,
    orgId: actor.reviewer.organisationId,
    partyType: 'consultant',
    partyTypeId: 'supervision_consultant',
    assignments: [
      {
        roleId: 'lead_consultant_design_manager',
        scope: { level: 'project', projectId: IDS.projectA1 },
        disciplines: ['GEN'],
        locationPrefixes: ['/site'],
      },
    ],
  };

  it('tells the company of the step that nobody is eligible, and does not refuse it', async () => {
    harness.candidates.set('review', []);
    const state = await submit('wf.makers');
    const review = stepByKey(state, 'review');
    const { logger } = createCapturingLogger();
    const service = new StepReassignService({
      engine: harness.engine,
      instances: new InstanceRepository(),
      templates: new TemplateRepository(),
      modules: { forRecordType: () => harness.module },
      resolver: {
        resolve: () => Promise.resolve([]),
        organisationOf: () => Promise.resolve(actor.reviewer.organisationId),
      },
      companies: new ParticipationRepository(),
      switches: { isRecordTypeEnabled: () => true },
      stageOf: readProjectStage,
      logger,
    });

    await expect(
      inScope(harness, actor.reviewer, (tx) =>
        service.reassign(tx, {
          principal: lead,
          actor: actor.reviewer,
          projectId: IDS.projectA1,
          stepId: review.id,
          reason: 'Nobody holds the role.',
          expectedStepRowVersion: review.rowVersion,
        }),
      ),
    ).rejects.toMatchObject({ rule: 'NO_ELIGIBLE_ASSIGNEE', status: 422 });
  });
});
