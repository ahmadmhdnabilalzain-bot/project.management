import { randomUUID } from 'node:crypto';
import type { WorkflowDecisionOutcome } from '@pm/contracts';
import type { Principal, ProjectStage, RoleId } from '@pm/policy';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import { InstanceRepository } from '../src/modules/platform/workflow/persistence/instance-repository.js';
import type { ActorContext } from '../src/modules/platform/workflow/ports.js';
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
const switchedOff = new Set<string>();
const logged: unknown[][] = [];
/** The stage the project is at, as the service reads it. */
let stage: ProjectStage = 'construction';

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  service = new StepDecisionService({
    engine: harness.engine,
    instances: new InstanceRepository(),
    templates: harness.templates,
    modules: { forRecordType: () => harness.module },
    switches: { isRecordTypeEnabled: (type) => !switchedOff.has(type) },
    stageOf: () => Promise.resolve({ stage, earlyWorks: false }),
    logger: {
      debug: (...args: unknown[]) => logged.push(args),
      info: (...args: unknown[]) => logged.push(args),
      error: (...args: unknown[]) => logged.push(args),
    },
  });
  await publishTemplate(
    harness,
    'wf.outcome_permission',
    definition(
      serial(
        step('review', { outcomes: [{ outcome: 'approved', permission: 'payment:approve' }] }),
      ),
    ),
  );
  await publishTemplate(
    harness,
    'wf.ungated',
    definition(
      serial(step('review', { permission: 'approval_step:approve', outcomes: ['approved'] })),
    ),
  );
  await publishTemplate(
    harness,
    'wf.maker',
    definition(serial(step('review', { permission: 'wir:inspect', outcomes: ['approved'] }))),
  );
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

beforeEach(() => {
  stage = 'construction';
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

async function openStep(templateKey = 'wf.decision_route') {
  const snapshot = await inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: randomUUID() },
      templateKey,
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
    actor?: ActorContext;
    comment?: string;
  } = {},
) =>
  inScope(harness, overrides.actor ?? actor.reviewer, (tx) =>
    service.decide(tx, {
      principal: overrides.principal ?? principalWith('resident_engineer'),
      actor: overrides.actor ?? actor.reviewer,
      projectId: overrides.projectId ?? IDS.projectA1,
      stepId,
      outcome: overrides.outcome ?? 'approved',
      comment: overrides.comment,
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
    'refuses %s without the written reason, and records it with one',
    async (outcome) => {
      const open = await openStep();

      await expect(
        approve(open.id, { rowVersion: open.rowVersion, outcome }),
      ).rejects.toMatchObject({ status: 422, code: 'DECISION_COMMENT_REQUIRED' });
      await expect(
        approve(open.id, { rowVersion: open.rowVersion, outcome, comment: 'See sheet 3.' }),
      ).resolves.toMatchObject({ status: 'decided' });
    },
  );

  it('answers 409 for a decided step before it asks for the missing reason', async () => {
    const open = await openStep();
    const decided = await approve(open.id, { rowVersion: open.rowVersion });

    await expect(
      approve(open.id, { rowVersion: decided.rowVersion, outcome: 'rejected' }),
    ).rejects.toMatchObject({ rule: 'STEP_NOT_OPEN' });
  });

  it('asks for the permission of the chosen outcome, not only of the step', async () => {
    const open = await openStep('wf.outcome_permission');

    await expect(approve(open.id, { rowVersion: open.rowVersion })).rejects.toMatchObject({
      status: 404,
    });
  });

  it('refuses a holder of the role who is not an assignee of the step', async () => {
    const open = await openStep();

    await expect(
      approve(open.id, {
        principal: { ...principalWith('resident_engineer'), userId: actor.reviewer2.userId },
        actor: actor.reviewer2,
        rowVersion: open.rowVersion,
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('refuses an assignee acting for another company than the one assigned', async () => {
    const open = await openStep();
    const otherCompany = { ...actor.reviewer, organisationId: IDS.orgContractor };

    // The second call is the check a replay makes, where the engine is not asked.
    await expect(
      approve(open.id, { actor: otherCompany, rowVersion: open.rowVersion }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      inScope(harness, otherCompany, (tx) =>
        service.assertMayDecide(tx, {
          principal: principalWith('resident_engineer'),
          actor: otherCompany,
          projectId: IDS.projectA1,
          stepId: open.id,
          outcome: 'approved',
          expectedStepRowVersion: 0,
        }),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('refuses the maker of the record on a permission that separates duties', async () => {
    harness.candidates.set('review', [actor.author]);
    try {
      const open = await openStep('wf.maker');

      await expect(
        approve(open.id, {
          principal: { ...principalWith('resident_engineer'), userId: actor.author.userId },
          actor: actor.author,
          rowVersion: open.rowVersion,
        }),
      ).rejects.toMatchObject({ status: 403 });
    } finally {
      harness.candidates.delete('review');
    }
  });

  // The door `workflow-decision` of record-doors.ts: the service asks `isRecordTypeEnabled`.
  // The module is not loaded, so nobody can be asked whether the caller may read its record.
  it('refuses a record of a switched-off module before looking for it, and logs the refusal', async () => {
    const open = await openStep();
    switchedOff.add('submittal');
    logged.length = 0;
    try {
      await expect(approve(open.id, { rowVersion: open.rowVersion })).rejects.toMatchObject({
        status: 404,
        code: 'MODULE_DISABLED',
      });
    } finally {
      switchedOff.clear();
    }
    expect(logged.map(([fields]) => fields)).toEqual([
      expect.objectContaining({ resourceId: open.id, effect: 'deny', reason: 'MODULE_DISABLED' }),
    ]);
  });

  it('logs every decision, allow and deny, with its reason and no record data', async () => {
    const open = await openStep();
    logged.length = 0;

    await expect(
      approve(open.id, { principal: principalWith(null), rowVersion: open.rowVersion }),
    ).rejects.toMatchObject({ status: 404 });
    await approve(open.id, { rowVersion: open.rowVersion });

    expect(logged.map(([fields]) => fields)).toEqual([
      expect.objectContaining({
        principalId: actor.reviewer.userId,
        permission: 'submittal:review',
        resourceType: 'submittal',
        resourceId: open.id,
        effect: 'deny',
        visibility: 'hidden',
        reason: expect.any(String) as string,
      }),
      expect.objectContaining({ effect: 'allow', resourceId: open.id }),
    ]);
  });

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

  it('logs a refusal that no policy decision produced', async () => {
    const open = await openStep();
    await approve(open.id, { rowVersion: open.rowVersion });
    logged.length = 0;

    await expect(approve(open.id, { rowVersion: open.rowVersion })).rejects.toMatchObject({
      status: 409,
    });
    const unknown = randomUUID();
    await expect(approve(unknown)).rejects.toMatchObject({ status: 404 });

    const refusals = logged
      .map(([fields]) => fields as Record<string, unknown>)
      .filter((fields) => fields['effect'] === 'deny');
    expect(refusals).toEqual([
      expect.objectContaining({ resourceId: open.id, reason: 'STALE_VERSION' }),
      expect.objectContaining({ resourceId: unknown, reason: 'RESOURCE_NOT_FOUND' }),
    ]);
  });

  it('tells a caller who may see the record that its module is off, even without the right', async () => {
    const open = await openStep();
    switchedOff.add('submittal');
    try {
      // A holder of the role who is not an assignee would otherwise get a plain 403.
      await expect(
        approve(open.id, {
          rowVersion: open.rowVersion,
          actor: actor.author,
          principal: { ...principalWith('resident_engineer'), userId: actor.author.userId },
        }),
      ).rejects.toMatchObject({ code: 'MODULE_DISABLED' });
    } finally {
      switchedOff.clear();
    }
  });

  it('judges a repeat by the template version of the step, not by a newer one', async () => {
    const key = 'wf.versions';
    const publish = (permission: 'wir:inspect' | 'payment:approve') =>
      publishTemplate(
        harness,
        key,
        definition(serial(step('review', { permission, outcomes: ['approved', 'rejected'] }))),
      );
    await publish('wir:inspect');
    const open = await openStep(key);
    const instanceId = await inScope(harness, actor.reviewer, (tx) =>
      new InstanceRepository().findInstanceIdByStep(tx, IDS.projectA1, open.id),
    );
    if (instanceId === null) {
      throw new Error('no instance');
    }
    await inScope(harness, actor.reviewer, (tx) =>
      harness.engine.decide(tx, {
        actor: actor.reviewer,
        instanceId,
        stepId: open.id,
        outcome: 'rejected',
        comment: 'As noted.',
      }),
    );
    await publish('payment:approve');
    await inScope(harness, actor.author, (tx) =>
      harness.engine.resubmit(tx, { actor: actor.author, instanceId, factsPublic: {} }),
    );

    await expect(
      inScope(harness, actor.reviewer, (tx) =>
        service.assertMayDecide(tx, {
          principal: principalWith('resident_engineer'),
          actor: actor.reviewer,
          projectId: IDS.projectA1,
          stepId: open.id,
          outcome: 'rejected',
          comment: 'As noted.',
          expectedStepRowVersion: 1,
        }),
      ),
    ).resolves.toMatchObject({ instanceId });
  });
});

describe('a repeat by somebody who decided for a colleague', () => {
  it('is let through by the template version of the step, even once a newer one drops it', async () => {
    const key = 'wf.delegated.versions';
    const publish = (stepKey: string) =>
      publishTemplate(
        harness,
        key,
        definition(serial(step(stepKey, { permission: 'wir:inspect', outcomes: ['rejected'] }))),
      );
    await publish('review');
    const day = harness.clock.now().toISOString().slice(0, 10);
    await postgres.adminPool.query(
      `insert into workflow_delegation
         (tenant_id, owner_org_id, delegator_user_id, delegate_user_id, starts_on, ends_on,
          template_key, project_id)
       values ($1, $2, $3, $4, $5::date - 1, $5::date + 1, $6, $7)`,
      [
        IDS.tenantA,
        IDS.orgConsultant,
        IDS.userReviewer,
        IDS.userReviewer2,
        day,
        key,
        IDS.projectA1,
      ],
    );
    const delegate = { ...principalWith('resident_engineer'), userId: IDS.userReviewer2 };
    const open = await openStep(key);
    const request = { principal: delegate, actor: actor.reviewer2, outcome: 'rejected' } as const;
    await approve(open.id, { ...request, comment: 'As noted.', rowVersion: open.rowVersion });
    const instanceId = await inScope(harness, actor.reviewer2, (tx) =>
      new InstanceRepository().findInstanceIdByStep(tx, IDS.projectA1, open.id),
    );
    if (instanceId === null) {
      throw new Error('no instance');
    }
    await publish('approve');
    await inScope(harness, actor.author, (tx) =>
      harness.engine.resubmit(tx, { actor: actor.author, instanceId, factsPublic: {} }),
    );

    await expect(
      inScope(harness, actor.reviewer2, (tx) =>
        service.assertMayDecide(tx, {
          ...request,
          projectId: IDS.projectA1,
          stepId: open.id,
          comment: 'As noted.',
          expectedStepRowVersion: open.rowVersion,
        }),
      ),
    ).resolves.toMatchObject({ instanceId });
  });
});

describe('the stage gate on a decision', () => {
  it('records a decision in a stage that allows the record family', async () => {
    const open = await openStep();
    stage = 'handover';

    await expect(approve(open.id, { rowVersion: open.rowVersion })).resolves.toMatchObject({
      status: 'decided',
    });
  });

  it('refuses it in a stage that does not, after the caller is known to be allowed', async () => {
    const open = await openStep();
    stage = 'tender';
    logged.length = 0;

    await expect(approve(open.id, { rowVersion: open.rowVersion })).rejects.toMatchObject({
      code: 'STAGE_GATE_CLOSED',
      status: 422,
    });
    expect(logged.map(([fields]) => fields)).toContainEqual(
      expect.objectContaining({ effect: 'deny', reason: 'STAGE_GATE_CLOSED', stage: 'tender' }),
    );
  });

  it('refuses before a stored answer would be replayed', async () => {
    const open = await openStep('wf.maker');
    stage = 'appointment';

    await expect(
      inScope(harness, actor.reviewer, (tx) =>
        service.assertMayDecide(tx, {
          principal: principalWith('resident_engineer'),
          actor: actor.reviewer,
          projectId: IDS.projectA1,
          stepId: open.id,
          outcome: 'approved',
          expectedStepRowVersion: open.rowVersion,
        }),
      ),
    ).rejects.toMatchObject({ code: 'STAGE_GATE_CLOSED' });
  });

  it('records a decision of a family that is never gated', async () => {
    const open = await openStep('wf.ungated');
    stage = 'tender';

    await expect(approve(open.id, { rowVersion: open.rowVersion })).resolves.toMatchObject({
      status: 'decided',
    });
  });

  it('says nothing about the stage to who may not know of the record', async () => {
    const open = await openStep();
    stage = 'tender';

    await expect(
      approve(open.id, { rowVersion: open.rowVersion, principal: principalWith(null) }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });
});
