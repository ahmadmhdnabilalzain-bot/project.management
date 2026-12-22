import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import type { WorkflowSnapshot } from '../src/modules/platform/workflow/index.js';
import {
  actor,
  createHarness,
  grant,
  type Harness,
  IDS,
  inScope,
  joinContract,
  only,
  publishTemplate,
  seedWorld,
  stepByKey,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

/** What a closed instance keeps and what may never change afterwards. */

let postgres: WorkflowPostgres;
let harness: Harness;

const TEMPLATE = 'wf.closure';
const SLA = 'wf.closure_sla';
const OTHER_CONTRACT = 'd1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1';
const DAY = 86_400_000;

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  for (const contract of [IDS.contract, OTHER_CONTRACT]) {
    await joinContract(postgres, IDS.participantContractor, contract);
    await joinContract(postgres, IDS.participantConsultant, contract);
  }
  harness = createHarness(postgres);
  await publishTemplate(harness, TEMPLATE, definition(serial(step('review'), step('approve'))));
  await publishTemplate(
    harness,
    SLA,
    definition(
      serial(
        step('review', {
          sla: {
            due: { unit: 'calendar_days', amount: 2 },
            reminders: [{ fraction: 0.5 }],
            escalation: [],
          },
        }),
      ),
    ),
  );
});

afterAll(async () => {
  await postgres.stop();
});

beforeEach(() => {
  harness.module.locks = true;
  harness.module.beforeLock = null;
});

const start = (
  recordId: string,
  options: { templateKey?: string; previousInstanceId?: string } = {},
): Promise<WorkflowSnapshot> =>
  inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: recordId },
      templateKey: options.templateKey ?? TEMPLATE,
      factsPublic: {},
      previousInstanceId: options.previousInstanceId,
    }),
  );

const approve = (snapshot: WorkflowSnapshot, stepKey: string): Promise<WorkflowSnapshot> =>
  inScope(harness, actor.reviewer, (tx) =>
    harness.engine.decide(tx, {
      actor: actor.reviewer,
      instanceId: snapshot.state.id,
      stepId: stepByKey(snapshot.state, stepKey).id,
      outcome: 'approved',
    }),
  );

const systemWithdraw = (snapshot: WorkflowSnapshot, reasonCode: string) =>
  inScope(harness, actor.author, (tx) =>
    harness.engine.systemWithdraw(tx, { instanceId: snapshot.state.id, reasonCode }),
  );

const closeReasonOf = async (instanceId: string): Promise<string | null> =>
  only(
    (
      await postgres.adminPool.query<{ close_reason_code: string | null }>(
        `select close_reason_code from workflow_instance_all where id = $1`,
        [instanceId],
      )
    ).rows,
  ).close_reason_code;

const closedPayload = async (instanceId: string): Promise<Record<string, unknown>> =>
  only(
    (
      await postgres.adminPool.query<{ payload: Record<string, unknown> }>(
        `select payload from outbox_event
          where event_type = 'workflow.closed.v1' and payload->>'workflow_instance_id' = $1`,
        [instanceId],
      )
    ).rows,
  ).payload;

/** The database constraint that refused a statement, or `no error`. */
const refusedBy = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'no error',
    (error: unknown) => {
      const failure = error as { constraint?: string; cause?: { constraint?: string } };
      return failure.cause?.constraint ?? failure.constraint ?? String(error);
    },
  );

describe('why the system withdrew an instance', () => {
  it.each(['source_cleared', 'reassigned', 'cancelled', 'voided'])(
    'keeps "%s" on the row and publishes it',
    async (reason) => {
      const opened = await start(randomUUID());
      const withdrawn = await systemWithdraw(opened, reason);
      expect(withdrawn.state.closeReasonCode).toBe(reason);
      expect(await closeReasonOf(opened.state.id)).toBe(reason);
      expect(await closedPayload(opened.state.id)).toMatchObject({ reason_code: reason });
    },
  );

  it('has no reason for a close that a person caused', async () => {
    const opened = await start(randomUUID());
    await inScope(harness, actor.author, (tx) =>
      harness.engine.recall(tx, { actor: actor.author, instanceId: opened.state.id }),
    );
    expect(await closeReasonOf(opened.state.id)).toBeNull();
    expect(await closedPayload(opened.state.id)).not.toHaveProperty('reason_code');
  });

  it.each([
    [
      'a system withdrawal without a reason',
      `status = 'closed', close_outcome = 'withdrawn', closed_by = 'system'`,
      'workflow_instance_close_reason_required',
    ],
    [
      'a reason on an open instance',
      `close_reason_code = 'voided'`,
      'workflow_instance_close_reason_required',
    ],
    [
      'a reason outside the closed list',
      `status = 'closed', close_outcome = 'withdrawn', closed_by = 'system', close_reason_code = 'x'`,
      'workflow_instance_close_reason_valid',
    ],
  ])('the database refuses %s', async (_case, assignment, constraint) => {
    const opened = await start(randomUUID());
    const update = postgres.adminPool.query(
      `update workflow_instance set ${assignment} where id = $1`,
      [opened.state.id],
    );
    expect(await refusedBy(update)).toBe(constraint);
  });
});

describe('one timer fired twice at once', () => {
  it('fires it once and audits it once', async () => {
    const recordId = randomUUID();
    const opened = await start(recordId, { templateKey: SLA });
    const timer = only(
      (
        await postgres.adminPool.query<{ id: string }>(
          `select id from workflow_timer where instance_id = $1 order by fire_at limit 1`,
          [opened.state.id],
        )
      ).rows,
    );
    harness.clock.at = new Date(harness.clock.at.getTime() + 1.5 * DAY);
    // Both calls have read the timer as pending before either takes the record lock.
    let arrived = 0;
    let release: () => void = () => undefined;
    const both = new Promise<void>((resolve) => {
      release = resolve;
    });
    harness.module.beforeLock = async () => {
      arrived += 1;
      if (arrived === 2) release();
      await both;
    };
    const fire = () =>
      inScope(harness, actor.author, (tx) =>
        harness.engine.fireTimer(tx, timer.id, { accessLost: false }),
      );

    expect((await Promise.all([fire(), fire()])).sort()).toEqual(['fired', 'not_pending']);

    const audit = await postgres.adminPool.query(
      `select action from audit_event where record_id = $1 and action = 'workflow.timer_fired'`,
      [opened.state.id],
    );
    expect(audit.rows).toHaveLength(1);
  });
});

const FAMILIES = [
  ['wsh', ''],
  ['grt', 'grt_'],
  ['con', 'con_'],
] as const;

/** A closed instance of the class, with a decided step, its decision and (cancelled) timers. */
async function closedInstance(recordClass: 'wsh' | 'grt' | 'con'): Promise<WorkflowSnapshot> {
  const recordId = randomUUID();
  harness.module.register(recordId, {
    recordClass,
    contractId: recordClass === 'con' ? IDS.contract : null,
  });
  if (recordClass === 'grt') {
    await grant(postgres, 'submittal', recordId, IDS.orgContractor);
    await grant(postgres, 'submittal', recordId, IDS.orgConsultant);
  }
  // Withdrawn after the first step: one decided step with a decision, one cancelled step without.
  const reviewed = await approve(await start(recordId), 'review');
  return systemWithdraw(reviewed, 'voided');
}

const asApp = (statement: SQL) => inScope(harness, actor.reviewer, (tx) => tx.execute(statement));

describe.each(FAMILIES)('the children of a closed %s instance', (recordClass, prefix) => {
  const steps = sql.identifier(`${prefix}workflow_step`);
  const decisions = sql.identifier(`${prefix}workflow_decision`);

  it('cannot be reopened or added to by the application role', async () => {
    const closed = await closedInstance(recordClass);
    const id = closed.state.id;
    expect(
      await refusedBy(
        asApp(sql`update ${steps} set status = 'open', outcome = null where instance_id = ${id}`),
      ),
    ).toBe(`${prefix}workflow_step_parent_open`);
    const extraKey =
      recordClass === 'grt'
        ? sql`, record_type, record_id`
        : recordClass === 'con'
          ? sql`, contract_id`
          : sql``;
    expect(
      await refusedBy(
        asApp(sql`
          insert into ${steps} (tenant_id, project_id, instance_id, step_key, stage_index, cycle, template_version${extraKey})
          select tenant_id, project_id, instance_id, 'extra', 9, cycle, template_version${extraKey}
            from ${steps} where instance_id = ${id} limit 1`),
      ),
    ).toBe(`${prefix}workflow_step_parent_open`);
    expect(
      await refusedBy(
        asApp(sql`
          insert into ${decisions} (tenant_id, project_id, instance_id, step_id, step_key, cycle, actor_id, actor_organisation_id, outcome, decided_at${extraKey})
          select tenant_id, project_id, instance_id, ${stepByKey(closed.state, 'approve').id}, step_key, cycle, actor_id, actor_organisation_id, outcome, decided_at${extraKey}
            from ${decisions} where instance_id = ${id} limit 1`),
      ),
    ).toBe(`${prefix}workflow_decision_parent_open`);
    const stepId = stepByKey(closed.state, 'approve').id;
    // A timer repeats its instance's class key, exactly as steps and decisions do.
    const classValues =
      recordClass === 'grt'
        ? sql`, 'submittal', ${closed.state.recordId}`
        : recordClass === 'con'
          ? sql`, ${IDS.contract}`
          : sql``;
    const addTimer = (instanceId: string) =>
      asApp(sql`
        insert into ${sql.identifier(`${prefix}workflow_timer`)} (tenant_id, project_id, instance_id, step_id, kind, fire_at, party_org_id, participant_id${extraKey})
        values (${IDS.tenantA}, ${IDS.projectA1}, ${instanceId}, ${stepId}, 'escalation', now(), ${IDS.orgConsultant}, ${IDS.participantConsultant}${classValues})`);
    expect(await refusedBy(addTimer(id))).toBe(`${prefix}workflow_timer_parent_open`);
    // An instance that does not exist is refused by the foreign key, before the trigger.
    expect(await refusedBy(addTimer(randomUUID()))).toBe(`${prefix}workflow_timer_instance_fk`);
  });
});

describe('a revision under another contract', () => {
  it('cannot follow the instance of the first contract', async () => {
    const recordId = randomUUID();
    harness.module.register(recordId, { recordClass: 'con', contractId: IDS.contract });
    const first = await approve(await approve(await start(recordId), 'review'), 'approve');
    harness.module.register(recordId, { recordClass: 'con', contractId: OTHER_CONTRACT });
    await expect(start(recordId, { previousInstanceId: first.state.id })).rejects.toMatchObject({
      code: 'PREVIOUS_INSTANCE_CONTRACT_MISMATCH',
    });
  });
});

describe('maker-checker after a withdrawal and a restart', () => {
  it('keeps whoever prepared the record from reviewing it in the instance that follows', async () => {
    const templateKey = 'wf.closure.restart';
    await publishTemplate(
      harness,
      templateKey,
      definition(
        serial(
          step('prepare'),
          step('review', { constraints: { actorNot: ['step:prepare.actor'] } }),
        ),
      ),
    );
    const recordId = randomUUID();
    harness.candidates.set('prepare', [actor.reviewer, actor.reviewer2]);
    // Only the person who prepared the first instance could review the second.
    harness.candidates.set('review', [actor.reviewer]);
    const prepared = await approve(await start(recordId, { templateKey }), 'prepare');
    const withdrawn = await systemWithdraw(prepared, 'source_cleared');
    const restarted = await inScope(harness, actor.author, (tx) =>
      harness.engine.submit(tx, {
        actor: actor.author,
        record: { type: 'submittal', id: recordId },
        templateKey,
        factsPublic: {},
        previousInstanceId: withdrawn.state.id,
      }),
    );
    const opened = await inScope(harness, actor.reviewer2, (tx) =>
      harness.engine.decide(tx, {
        actor: actor.reviewer2,
        instanceId: restarted.state.id,
        stepId: stepByKey(restarted.state, 'prepare').id,
        outcome: 'approved',
      }),
    );

    expect(opened.state.priorActors).toEqual([
      { stepKey: 'prepare', actorId: actor.reviewer.userId },
      { stepKey: null, actorId: actor.author.userId },
    ]);
    expect(stepByKey(opened.state, 'review').status).toBe('unassignable');
    harness.candidates.clear();
  });
});

describe('a chain of three instances', () => {
  it('still bars who made the first one, and runs on template version 2', async () => {
    const templateKey = 'wf.closure.chain';
    const two = definition(
      serial(
        step('prepare'),
        step('review', { constraints: { actorNot: ['step:prepare.actor'] } }),
      ),
    );
    await publishTemplate(harness, templateKey, two);
    await publishTemplate(harness, templateKey, two);
    const recordId = randomUUID();
    const next = (previousInstanceId: string) =>
      inScope(harness, actor.author, (tx) =>
        harness.engine.submit(tx, {
          actor: actor.author,
          record: { type: 'submittal', id: recordId },
          templateKey,
          factsPublic: {},
          previousInstanceId,
        }),
      );
    harness.candidates.set('prepare', [actor.reviewer]);
    harness.candidates.set('review', [actor.reviewer2]);
    const first = await approve(await start(recordId, { templateKey }), 'prepare');
    const second = await next((await systemWithdraw(first, 'source_cleared')).state.id);
    const third = await next((await systemWithdraw(second, 'source_cleared')).state.id);

    expect(third.state.priorActors).toContainEqual({
      stepKey: 'prepare',
      actorId: actor.reviewer.userId,
    });
    const versions = await postgres.adminPool.query<{ template_version: number }>(
      `select distinct template_version from workflow_step where instance_id = $1`,
      [third.state.id],
    );
    expect(versions.rows).toEqual([{ template_version: 2 }]);
    harness.candidates.clear();
  });
});

describe('a new version that renames the preparing step between two cycles', () => {
  it('still bars the submitter from checking, on the loaded instance', async () => {
    const templateKey = 'wf.closure.renamed';
    await publishTemplate(harness, templateKey, definition(serial(step('draft'), step('review'))));
    const recordId = randomUUID();
    harness.candidates.set('draft', [actor.reviewer]);
    harness.candidates.set('prepare', [actor.reviewer]);
    harness.candidates.set('review', [actor.reviewer2]);
    const drafted = await approve(await start(recordId, { templateKey }), 'draft');
    const returned = await inScope(harness, actor.reviewer2, (tx) =>
      harness.engine.decide(tx, {
        actor: actor.reviewer2,
        instanceId: drafted.state.id,
        stepId: stepByKey(drafted.state, 'review').id,
        outcome: 'rejected',
        comment: 'Returned for the drawing.',
      }),
    );
    await publishTemplate(
      harness,
      templateKey,
      definition(
        serial(
          step('prepare'),
          step('review', { constraints: { actorNot: ['step:prepare.actor'] } }),
        ),
      ),
    );
    harness.candidates.set('review', [actor.author]);
    const resubmitted = await inScope(harness, actor.author, (tx) =>
      harness.engine.resubmit(tx, {
        actor: actor.author,
        instanceId: returned.state.id,
        factsPublic: {},
      }),
    );
    const prepared = await approve(resubmitted, 'prepare');

    expect(stepByKey(prepared.state, 'review').status).toBe('unassignable');
    harness.candidates.clear();
  });
});
