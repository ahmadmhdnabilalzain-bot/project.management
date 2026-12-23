import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import { WorkflowRuleError } from '../src/modules/platform/workflow/index.js';
import {
  actor,
  stepAt,
  createHarness,
  type Harness,
  IDS,
  inScope,
  publishTemplate,
  seedWorld,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

let postgres: WorkflowPostgres;
let harness: Harness;

const TEMPLATE = 'wf.two_step';

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  await publishTemplate(harness, TEMPLATE, definition(serial(step('review'), step('approve'))));
});

afterAll(async () => {
  await postgres.stop();
});

const submit = (recordId: string = randomUUID()) =>
  inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: recordId },
      templateKey: TEMPLATE,
      factsPublic: {},
    }),
  );

const adminRows = async <T extends object>(query: string, params: unknown[] = []): Promise<T[]> =>
  (await postgres.adminPool.query<T>(query, params)).rows;

describe('the step hooks', () => {
  it('leave no trace of the decision when the next step cannot be opened', async () => {
    const { state } = await submit();
    const first = stepAt(state, 0);
    harness.module.failOnStepOpened = new Error('the record cannot be shared');
    try {
      await expect(
        inScope(harness, actor.reviewer, (tx) =>
          harness.engine.decide(tx, {
            actor: actor.reviewer,
            instanceId: state.id,
            stepId: first.id,
            outcome: 'approved',
          }),
        ),
      ).rejects.toMatchObject({
        site: { hook: 'onStepOpened', recordType: 'submittal', instanceId: state.id },
        cause: { message: 'the record cannot be shared' },
      });
    } finally {
      harness.module.failOnStepOpened = null;
    }

    const steps = await adminRows<{ status: string }>(
      `select status from workflow_step where instance_id = $1 order by stage_index`,
      [state.id],
    );
    expect(steps.map((row) => row.status)).toEqual(['open', 'pending']);
    const [counts] = await adminRows<{ decisions: string; items: string }>(
      `select (select count(*) from workflow_decision where instance_id = $1) as decisions,
              (select count(*) from work_item where instance_id = $1 and status = 'open') as items`,
      [state.id],
    );
    expect(counts).toEqual({ decisions: '0', items: '1' });
  });
});

describe('submit, decide and close', () => {
  it('opens the first step, hands a private work item to its candidate and emits step_opened', async () => {
    harness.candidates.set('review', [actor.reviewer]);
    const { state } = await submit();

    expect(state.status).toBe('open');
    expect(state.steps.map((s) => [s.key, s.status])).toEqual([
      ['review', 'open'],
      ['approve', 'pending'],
    ]);
    const items = await adminRows<{ owner_user_id: string; status: string }>(
      `select owner_user_id, status from work_item where step_id = $1`,
      [state.steps[0]?.id],
    );
    expect(items).toEqual([{ owner_user_id: IDS.userReviewer, status: 'open' }]);
    const events = await adminRows<{ event_type: string; aggregate_type: string }>(
      `select event_type, aggregate_type from outbox_event where payload->>'workflow_instance_id' = $1`,
      [state.id],
    );
    expect(events).toEqual([
      { event_type: 'workflow.step_opened.v1', aggregate_type: 'workflow_step' },
    ]);
  });

  it('runs both steps to approval, calls onClosed once in the same transaction, and keeps the audit chain linear', async () => {
    harness.candidates.set('review', [actor.reviewer]);
    harness.candidates.set('approve', [actor.reviewer2]);
    const closedBefore = harness.module.closed.length;
    const { state } = await submit();
    const first = stepAt(state, 0);

    const afterFirst = await inScope(harness, actor.reviewer, (tx) =>
      harness.engine.decide(tx, {
        actor: actor.reviewer,
        instanceId: state.id,
        stepId: first.id,
        outcome: 'approved',
      }),
    );
    expect(afterFirst.state.steps.map((s) => s.status)).toEqual(['decided', 'open']);

    const second = stepAt(afterFirst.state, 1);
    // The test clock is fixed; move it so the two decisions have distinct times.
    harness.clock.at = new Date(harness.clock.at.getTime() + 60_000);
    const final = await inScope(harness, actor.reviewer2, (tx) =>
      harness.engine.decide(tx, {
        actor: actor.reviewer2,
        instanceId: state.id,
        stepId: second.id,
        outcome: 'approved',
      }),
    );

    expect(final.state.status).toBe('closed');
    expect(final.state.closeOutcome).toBe('approved');
    expect(harness.module.closed).toHaveLength(closedBefore + 1);
    expect(harness.module.closed.at(-1)).toMatchObject({
      instanceId: state.id,
      outcome: 'approved',
      cycle: 1,
    });

    const decisions = await adminRows<{ step_key: string; outcome: string }>(
      `select step_key, outcome from workflow_decision where instance_id = $1 order by decided_at, id`,
      [state.id],
    );
    expect(decisions).toEqual([
      { step_key: 'review', outcome: 'approved' },
      { step_key: 'approve', outcome: 'approved' },
    ]);
    const types = await adminRows<{ event_type: string }>(
      `select event_type from outbox_event where payload->>'workflow_instance_id' = $1 order by seq`,
      [state.id],
    );
    expect(types.map((row) => row.event_type)).toEqual([
      'workflow.step_opened.v1',
      'workflow.step_decided.v1',
      'workflow.step_opened.v1',
      'workflow.step_decided.v1',
      'workflow.closed.v1',
    ]);
    const open = await adminRows<{ n: string }>(
      `select count(*) as n from work_item where instance_id = $1 and status = 'open'`,
      [state.id],
    );
    expect(open[0]?.n).toBe('0');
    const audit = await adminRows<{ action: string }>(
      `select action from audit_event where record_id = $1 order by seq`,
      [state.id],
    );
    expect(audit.map((row) => row.action)).toEqual([
      'workflow.submit',
      'workflow.decide',
      'workflow.decide',
    ]);
  });

  it('refuses a second instance for one record', async () => {
    const recordId = randomUUID();
    await submit(recordId);
    await expect(submit(recordId)).rejects.toMatchObject({ code: 'INSTANCE_ALREADY_OPEN' });
  });

  it('returns revise_and_resubmit to the author, then a resubmission opens cycle 2 without editing cycle 1', async () => {
    harness.candidates.set('review', [actor.reviewer]);
    const { state } = await submit();
    const first = stepAt(state, 0);
    const returned = await inScope(harness, actor.reviewer, (tx) =>
      harness.engine.decide(tx, {
        actor: actor.reviewer,
        instanceId: state.id,
        stepId: first.id,
        outcome: 'revise_and_resubmit',
        comment: 'As noted.',
      }),
    );
    expect(returned.state.status).toBe('awaiting_resubmission');

    const again = await inScope(harness, actor.author, (tx) =>
      harness.engine.resubmit(tx, { actor: actor.author, instanceId: state.id, factsPublic: {} }),
    );
    expect(again.state.cycle).toBe(2);
    expect(again.state.steps.every((s) => s.cycle === 2)).toBe(true);

    const cycle1 = await adminRows<{ status: string; outcome: string | null }>(
      `select status, outcome from workflow_step where instance_id = $1 and cycle = 1 and step_key = 'review'`,
      [state.id],
    );
    expect(cycle1).toEqual([{ status: 'decided', outcome: 'revise_and_resubmit' }]);
  });

  it('rejects a stale step version with 409 and leaves the step open', async () => {
    harness.candidates.set('review', [actor.reviewer]);
    const { state } = await submit();
    const first = stepAt(state, 0);
    await expect(
      inScope(harness, actor.reviewer, (tx) =>
        harness.engine.decide(tx, {
          actor: actor.reviewer,
          instanceId: state.id,
          stepId: first.id,
          outcome: 'approved',
          expectedStepRowVersion: first.rowVersion + 5,
        }),
      ),
    ).rejects.toMatchObject({ code: 'STALE_VERSION', status: 409 });
    const rows = await adminRows<{ status: string }>(
      `select status from workflow_step where id = $1`,
      [first.id],
    );
    expect(rows).toEqual([{ status: 'open' }]);
  });

  it('refuses a person who is not an assignee, and the submitter on a maker-checker step', async () => {
    const key = 'wf.maker_checker';
    const checked = step('review', { constraints: { actorNot: ['instance.submitter'] } });
    await publishTemplate(harness, key, definition(serial(checked)));
    harness.candidates.set('review', [actor.reviewer, actor.author]);
    const { state } = await inScope(harness, actor.author, (tx) =>
      harness.engine.submit(tx, {
        actor: actor.author,
        record: { type: 'submittal', id: randomUUID() },
        templateKey: key,
        factsPublic: {},
      }),
    );
    const first = stepAt(state, 0);
    const decideAs = (who: (typeof actor)[keyof typeof actor]) =>
      inScope(harness, who, (tx) =>
        harness.engine.decide(tx, {
          actor: who,
          instanceId: state.id,
          stepId: first.id,
          outcome: 'approved',
        }),
      );

    await expect(decideAs(actor.client)).rejects.toBeInstanceOf(WorkflowRuleError);
    await expect(decideAs(actor.author)).rejects.toMatchObject({ code: 'SEGREGATION_OF_DUTIES' });
  });

  it('rolls the whole decision back when the module hook fails, leaving the step open', async () => {
    harness.candidates.set('review', [actor.reviewer]);
    harness.candidates.set('approve', [actor.reviewer2]);
    const { state } = await submit();
    const first = stepAt(state, 0);
    await inScope(harness, actor.reviewer, (tx) =>
      harness.engine.decide(tx, {
        actor: actor.reviewer,
        instanceId: state.id,
        stepId: first.id,
        outcome: 'approved',
      }),
    );
    const second = stepAt(
      (await inScope(harness, actor.reviewer2, (tx) => harness.engine.get(tx, state.id))).state,
      1,
    );
    harness.module.failOnClose = new Error('record module is down');
    try {
      await expect(
        inScope(harness, actor.reviewer2, (tx) =>
          harness.engine.decide(tx, {
            actor: actor.reviewer2,
            instanceId: state.id,
            stepId: second.id,
            outcome: 'approved',
          }),
        ),
      ).rejects.toMatchObject({
        site: { hook: 'onClosed', instanceId: state.id, stepId: null },
        cause: { message: 'record module is down' },
      });
    } finally {
      harness.module.failOnClose = null;
    }
    const rows = await adminRows<{ status: string }>(
      `select status from workflow_step where id = $1`,
      [second.id],
    );
    expect(rows).toEqual([{ status: 'open' }]);
    const decisions = await adminRows<{ n: string }>(
      `select count(*) as n from workflow_decision where step_id = $1`,
      [second.id],
    );
    expect(decisions[0]?.n).toBe('0');
  });

  it('resubmits on the then-current published version, and only for the submitting organisation', async () => {
    const key = 'wf.versioned';
    await publishTemplate(harness, key, definition(serial(step('review'))));
    harness.candidates.set('review', [actor.reviewer]);
    const { state } = await inScope(harness, actor.author, (tx) =>
      harness.engine.submit(tx, {
        actor: actor.author,
        record: { type: 'submittal', id: randomUUID() },
        templateKey: key,
        factsPublic: {},
      }),
    );
    expect(state.templateVersion).toBe(1);
    await inScope(harness, actor.reviewer, (tx) =>
      harness.engine.decide(tx, {
        actor: actor.reviewer,
        instanceId: state.id,
        stepId: stepAt(state, 0).id,
        outcome: 'revise_and_resubmit',
        comment: 'As noted.',
      }),
    );
    // A tighter version 2 is published while the record is with its author.
    await publishTemplate(
      harness,
      key,
      definition(serial(step('review'), step('approve', { permission: 'submittal:approve' }))),
    );

    await expect(
      inScope(harness, actor.client, (tx) =>
        harness.engine.resubmit(tx, { actor: actor.client, instanceId: state.id, factsPublic: {} }),
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

    const again = await inScope(harness, actor.author, (tx) =>
      harness.engine.resubmit(tx, { actor: actor.author, instanceId: state.id, factsPublic: {} }),
    );
    expect(again.state.templateVersion).toBe(2);
    expect(again.state.steps.map((s) => s.key)).toEqual(['review', 'approve']);
  });
});

describe('a hook and the engine', () => {
  it('refuses a hook that calls the engine, and rolls the decision back', async () => {
    const { state } = await submit();
    harness.module.duringStepOpened = async (tx) => {
      await harness.engine.systemWithdraw(tx, {
        instanceId: state.id,
        reasonCode: 'source_cleared',
      });
    };
    try {
      await expect(
        inScope(harness, actor.reviewer, (tx) =>
          harness.engine.decide(tx, {
            actor: actor.reviewer,
            instanceId: state.id,
            stepId: stepAt(state, 0).id,
            outcome: 'approved',
          }),
        ),
      ).rejects.toMatchObject({ cause: { message: 'A record hook may not call the engine.' } });
    } finally {
      harness.module.duringStepOpened = null;
    }
    const rows = await adminRows<{ status: string }>(
      `select status from workflow_instance where id = $1`,
      [state.id],
    );
    expect(rows).toEqual([{ status: 'open' }]);
    expect(harness.logged.at(-1)).toMatchObject({
      code: 'WORKFLOW_HOOK_FAILED',
      hook: 'onStepOpened',
      instanceId: state.id,
    });
  });

  it('tells the hook which person acts', async () => {
    const causes: unknown[] = [];
    harness.module.duringStepOpened = (_tx, context) => {
      causes.push(context.cause);
      return Promise.resolve();
    };
    try {
      await submit();
    } finally {
      harness.module.duringStepOpened = null;
    }
    expect(causes).toEqual([
      {
        kind: 'person',
        userId: actor.author.userId,
        organisationId: actor.author.organisationId,
      },
    ]);
  });
});

describe('publishing a new version of a template', () => {
  it('refuses to rename a step a maker-checker rule names', async () => {
    const key = 'wf.permanent';
    const rule = { constraints: { actorNot: ['step:prepare.actor'] } };
    await publishTemplate(harness, key, definition(serial(step('prepare'), step('check', rule))));

    await expect(
      publishTemplate(harness, key, definition(serial(step('draft'), step('check')))),
    ).rejects.toMatchObject({ code: 'TEMPLATE_INVALID' });
    await expect(
      publishTemplate(harness, key, definition(serial(step('prepare'), step('check')))),
    ).resolves.toBe(2);
  });
});
