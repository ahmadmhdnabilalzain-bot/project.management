import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { WorkflowDecisionOutcome } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
import {
  type ActorContext,
  actor,
  createHarness,
  grant,
  type Harness,
  IDS,
  inScope,
  joinContract,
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

async function openStep(recordId: string = randomUUID()) {
  const snapshot = await inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: recordId },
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
  it.each(['\u200B\u200B', '\u3164', '\u202B\u202C'])(
    'refuses one that shows nothing (%j)',
    async (comment) => {
      const open = await openStep();

      await expect(decide(open, 'rejected', comment)).rejects.toMatchObject({ status: 400 });
    },
  );

  it('stores Arabic as it was written', async () => {
    const open = await openStep();
    const arabic =
      '\u0627\u0644\u0645\u062E\u0637\u0637 \u200F\u2067A-101\u2069 \u0646\u0627\u0642\u0635.';

    await decide(open, 'rejected', arabic);

    await expect(read(open.instanceId)).resolves.toMatchObject([{ comment: arabic }]);
  });

  it('reads every cycle back, oldest first', async () => {
    const open = await openStep();
    await decide(open, 'revise_and_resubmit', 'Add the grid.');
    harness.clock.at = new Date(harness.clock.at.getTime() + 1000);
    const again = await inScope(harness, actor.author, (tx) =>
      harness.engine.resubmit(tx, {
        actor: actor.author,
        instanceId: open.instanceId,
        factsPublic: {},
      }),
    );
    harness.clock.at = new Date(harness.clock.at.getTime() + 1000);
    await decide(
      { instanceId: open.instanceId, step: stepByKey(again.state, 'review') },
      'approved_with_comments',
      'Better.',
    );

    await expect(read(open.instanceId)).resolves.toMatchObject([
      { cycle: 1, outcome: 'revise_and_resubmit', comment: 'Add the grid.' },
      { cycle: 2, outcome: 'approved_with_comments', comment: 'Better.' },
    ]);
  });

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
    // No digits: a random id can hold `aed1…`, which the money guard rightly reads as an amount.
    const comment = `canary-${randomUUID().replaceAll(/\d/g, (digit) => 'ghijklmnop'.charAt(Number(digit)))}`;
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

describe.each([
  ['wsh', 'workflow_decision'],
  ['grt', 'grt_workflow_decision'],
  ['con', 'con_workflow_decision'],
] as const)('a comment on a %s record', (recordClass, table) => {
  let instanceId: string;

  beforeAll(async () => {
    const recordId = randomUUID();
    harness.module.register(recordId, {
      recordClass,
      contractId: recordClass === 'con' ? IDS.contract : null,
    });
    if (recordClass === 'grt') {
      await grant(postgres, 'submittal', recordId, IDS.orgContractor);
      await grant(postgres, 'submittal', recordId, IDS.orgConsultant);
    }
    if (recordClass === 'con') {
      await joinContract(postgres, IDS.participantContractor);
      await joinContract(postgres, IDS.participantConsultant);
    }
    const open = await openStep(recordId);
    instanceId = open.instanceId;
    await decide(open, 'rejected', 'For the parties only.');
  });

  const rowsSeenBy = async (who: ActorContext) => {
    const result = await inScope(harness, who, (tx) =>
      tx.execute(
        sql`select comment from ${sql.identifier(table)} where instance_id = ${instanceId}`,
      ),
    );
    return result.rows;
  };

  it(`is read by the parties${recordClass === 'wsh' ? ' and the rest of the project' : ' only'}`, async () => {
    await expect(rowsSeenBy(actor.reviewer)).resolves.toHaveLength(1);
    await expect(rowsSeenBy(actor.client)).resolves.toHaveLength(recordClass === 'wsh' ? 1 : 0);
    const asClient = inScope(harness, actor.client, (tx) =>
      harness.engine.decisionsOf(tx, instanceId),
    );
    if (recordClass === 'wsh') {
      await expect(asClient).resolves.toHaveLength(1);
    } else {
      await expect(asClient).rejects.toMatchObject({ status: 404 });
    }
  });

  it('is held to the length by the database itself', async () => {
    const copy = postgres.adminPool.query(
      `insert into ${table} select (jsonb_populate_record(d, jsonb_build_object(
         'id', gen_random_uuid(), 'comment', repeat('x', 4001)))).*
         from ${table} d where d.instance_id = $1`,
      [instanceId],
    );

    await expect(copy).rejects.toMatchObject({ constraint: `${table}_comment_length` });
  });
});
