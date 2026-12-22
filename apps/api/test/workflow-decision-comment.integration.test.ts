import { randomUUID } from 'node:crypto';
import type { WorkflowDecisionOutcome } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import {
  actor,
  createHarness,
  type Harness,
  inScope,
  publishTemplate,
  seedWorld,
  stepByKey,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

/** The comment of a decision, on the database (contract of #295, RULINGS §22 and §23). */
let postgres: WorkflowPostgres;
let harness: Harness;

const KEY = 'wf.comment';

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  await publishTemplate(
    harness,
    KEY,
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

async function openStep() {
  const snapshot = await inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: randomUUID() },
      templateKey: KEY,
      factsPublic: {},
    }),
  );
  return { instanceId: snapshot.state.id, step: stepByKey(snapshot.state, 'review') };
}

const decide = (
  open: Awaited<ReturnType<typeof openStep>>,
  outcome: WorkflowDecisionOutcome,
  comment?: string,
) =>
  inScope(harness, actor.reviewer, (tx) =>
    harness.engine.decide(tx, {
      actor: actor.reviewer,
      instanceId: open.instanceId,
      stepId: open.step.id,
      outcome,
      comment,
    }),
  );

const read = (instanceId: string) =>
  inScope(harness, actor.reviewer, (tx) => harness.engine.decisionsOf(tx, instanceId));

describe('the comment of a decision', () => {
  it.each(['approved_with_comments', 'revise_and_resubmit', 'rejected'] as const)(
    'refuses %s without one',
    async (outcome) => {
      const open = await openStep();

      await expect(decide(open, outcome)).rejects.toMatchObject({
        status: 422,
        code: 'DECISION_COMMENT_REQUIRED',
      });
      await expect(read(open.instanceId)).resolves.toEqual([]);
    },
  );

  it('stores it trimmed and reads it back with the decision', async () => {
    const open = await openStep();

    await decide(open, 'rejected', '  The fire rating is missing.\nSee sheet 3.  ');

    await expect(read(open.instanceId)).resolves.toEqual([
      {
        stepId: open.step.id,
        stepKey: 'review',
        cycle: 1,
        outcome: 'rejected',
        actorUserId: actor.reviewer.userId,
        organisationId: actor.reviewer.organisationId,
        decidedAt: expect.any(String) as string,
        hasComment: true,
        comment: 'The fire rating is missing.\nSee sheet 3.',
      },
    ]);
  });

  it('is optional on an approval', async () => {
    const open = await openStep();

    await decide(open, 'approved');

    await expect(read(open.instanceId)).resolves.toMatchObject([
      { hasComment: false, comment: null },
    ]);
  });

  it.each([
    ['blank', '   '],
    ['too long', 'x'.repeat(4001)],
    ['holding a NUL character', 'a\u0000b'],
  ])('refuses one that is %s', async (_case, comment) => {
    const open = await openStep();

    await expect(decide(open, 'approved', comment)).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
    });
  });

  it('takes 4,000 characters', async () => {
    const open = await openStep();

    await decide(open, 'rejected', 'x'.repeat(4000));

    await expect(read(open.instanceId)).resolves.toMatchObject([{ hasComment: true }]);
  });

  it('refuses one that states an amount', async () => {
    const open = await openStep();

    await expect(decide(open, 'rejected', 'Add AED 25,000 for this.')).rejects.toMatchObject({
      status: 422,
      code: 'MONEY_IN_TEXT',
    });
  });

  it('is kept out of the logs, events and audit rows', async () => {
    const open = await openStep();
    const comment = `canary-${randomUUID()}`;
    harness.logged.length = 0;

    await decide(open, 'rejected', comment);

    const { rows } = await postgres.adminPool.query<{ found: string }>(
      `select 'outbox' as found from outbox_event where payload::text like $1
       union all select 'audit' from audit_event as event where row_to_json(event)::text like $1`,
      [`%${comment}%`],
    );
    expect(rows).toEqual([]);
    expect(JSON.stringify(harness.logged)).not.toContain(comment);
  });

  it('cannot be changed once stored, even by the database owner', async () => {
    const open = await openStep();
    await decide(open, 'rejected', 'First words.');

    await expect(
      postgres.adminPool.query(`update workflow_decision set comment = 'Other words.'`),
    ).rejects.toThrow();
  });
});
