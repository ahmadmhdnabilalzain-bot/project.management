import { randomUUID } from 'node:crypto';
import type { WorkflowDecisionOutcome } from '@pm/contracts';
import type { Principal, RoleId } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import { InstanceRepository } from '../src/modules/platform/workflow/persistence/instance-repository.js';
import { StepDecisionService } from '../src/modules/platform/workflow/step-decision.service.js';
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
let service: StepDecisionService;

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  service = new StepDecisionService({
    engine: harness.engine,
    instances: new InstanceRepository(),
    templates: harness.templates,
    modules: { forRecordType: () => harness.module },
  });
  await publishTemplate(
    harness,
    'wf.decision_route',
    definition(
      serial(
        step('review', {
          outcomes: ['approved', 'approved_with_comments', 'revise_and_resubmit', 'rejected'],
        }),
      ),
    ),
  );
});

afterAll(async () => {
  await postgres.stop();
});

const principalWith = (roleId: RoleId | null): Principal => ({
  userId: actor.reviewer.userId,
  tenantId: IDS.tenantA,
  orgId: actor.reviewer.organisationId,
  partyType: 'consultant',
  partyTypeId: 'supervision_consultant',
  assignments:
    roleId === null
      ? []
      : [
          {
            roleId,
            scope: { level: 'project', projectId: IDS.projectA1 },
            disciplines: ['GEN'],
            locationPrefixes: ['/site'],
          },
        ],
});

async function openStep() {
  const snapshot = await inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: randomUUID() },
      templateKey: 'wf.decision_route',
      factsPublic: {},
    }),
  );
  return stepByKey(snapshot.state, 'review');
}

const approve = (
  stepId: string,
  overrides: {
    principal?: Principal;
    projectId?: string;
    rowVersion?: number;
    outcome?: WorkflowDecisionOutcome;
  } = {},
) =>
  inScope(harness, actor.reviewer, (tx) =>
    service.decide(tx, {
      principal: overrides.principal ?? principalWith('resident_engineer'),
      actor: actor.reviewer,
      projectId: overrides.projectId ?? IDS.projectA1,
      stepId,
      outcome: overrides.outcome ?? 'approved',
      expectedStepRowVersion: overrides.rowVersion ?? 1,
    }),
  );

describe('deciding a step', () => {
  it('records the decision and returns the step with its new version', async () => {
    const open = await openStep();

    const decided = await approve(open.id, { rowVersion: open.rowVersion });

    expect(decided).toMatchObject({ id: open.id, status: 'decided', outcome: 'approved' });
    expect(decided.rowVersion).toBeGreaterThan(open.rowVersion);
  });

  it('answers 404 for a step that is unknown or belongs to another project', async () => {
    const open = await openStep();

    await expect(approve(randomUUID())).rejects.toMatchObject({ status: 404 });
    await expect(
      approve(open.id, { projectId: randomUUID(), rowVersion: open.rowVersion }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('refuses a candidate whose roles do not give the permission of the outcome', async () => {
    const open = await openStep();

    await expect(
      approve(open.id, { principal: principalWith(null), rowVersion: open.rowVersion }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('refuses a stale step version', async () => {
    const open = await openStep();

    await expect(approve(open.id, { rowVersion: open.rowVersion + 5 })).rejects.toMatchObject({
      status: 409,
    });
  });

  it.each(['rejected', 'revise_and_resubmit', 'approved_with_comments'] as const)(
    'refuses %s, which needs a written reason nothing can store yet',
    async (outcome) => {
      const open = await openStep();

      await expect(
        approve(open.id, { rowVersion: open.rowVersion, outcome }),
      ).rejects.toMatchObject({ status: 422, code: 'DECISION_COMMENT_UNAVAILABLE' });
      await expect(approve(open.id, { rowVersion: open.rowVersion })).resolves.toMatchObject({
        status: 'decided',
      });
    },
  );

  it('answers 404 to a candidate who is not on the access list of a confidential record', async () => {
    const open = await openStep();
    harness.module.confidentialFor = [actor.author.userId];

    await expect(approve(open.id, { rowVersion: open.rowVersion })).rejects.toMatchObject({
      status: 404,
    });
    harness.module.confidentialFor = [actor.reviewer.userId];
    await expect(approve(open.id, { rowVersion: open.rowVersion })).resolves.toMatchObject({
      status: 'decided',
    });
    harness.module.confidentialFor = null;
  });
});
