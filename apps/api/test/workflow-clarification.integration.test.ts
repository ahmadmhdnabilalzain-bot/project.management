import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { definition, serial, step } from '../src/modules/platform/workflow/domain/fixtures.js';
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

/** A question to the submitter through the real engine and database (ADR-0014 D3). */

let postgres: WorkflowPostgres;
let harness: Harness;

const KEY = 'wf.clarification';
const HOUR = 3_600_000;
const T0 = new Date('2026-12-07T08:00:00.000Z');
const at = (hours: number) => new Date(T0.getTime() + hours * HOUR);

const chain = definition(
  serial(
    step('review', {
      clarification: { max: 1 },
      sla: {
        due: { unit: 'hours', amount: 10 },
        reminders: [{ fraction: 0.5 }, { fraction: 0.8 }],
        escalation: [],
        pauseOn: ['request_clarification'],
      },
    }),
  ),
);

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  await publishTemplate(harness, KEY, chain);
});

afterAll(async () => {
  await postgres.stop();
});

const rows = async <T extends object>(query: string, params: unknown[]): Promise<T[]> =>
  (await postgres.adminPool.query<T>(query, params)).rows;

async function submitted() {
  harness.clock.at = T0;
  const { state } = await inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: randomUUID() },
      templateKey: KEY,
      factsPublic: {},
    }),
  );
  return { instanceId: state.id, stepId: state.steps[0]?.id ?? '' };
}

type Instance = Awaited<ReturnType<typeof submitted>>;

const ask = (ids: Instance, hours: number) => {
  harness.clock.at = at(hours);
  return inScope(harness, actor.reviewer, (tx) =>
    harness.engine.requestClarification(tx, {
      ...ids,
      actor: actor.reviewer,
      comment: 'Which grid line?',
    }),
  );
};

const answer = (ids: Instance, hours: number) => {
  harness.clock.at = at(hours);
  return inScope(harness, actor.author, (tx) =>
    harness.engine.reply(tx, { ...ids, actor: actor.author, replyRef: randomUUID() }),
  );
};

const openItems = async ({ stepId }: Instance): Promise<string[]> =>
  (
    await rows<{ owner_user_id: string }>(
      `select owner_user_id from work_item where step_id = $1 and status = 'open'`,
      [stepId],
    )
  ).map((row) => row.owner_user_id);

const timers = ({ stepId }: Instance) =>
  rows<{ kind: string; status: string; fire_at: Date }>(
    `select kind, status, fire_at from workflow_timer
      where step_id = $1 and status <> 'cancelled' order by fire_at`,
    [stepId],
  );

const dueAt = async ({ stepId }: Instance): Promise<Date | null> =>
  (
    await rows<{ due_at: Date | null }>('select due_at from workflow_step where id = $1', [stepId])
  )[0]?.due_at ?? null;

describe('a question to the submitter', () => {
  it('moves the work item to the submitter, stops the clock and goes on with what was left', async () => {
    const ids = await submitted();
    expect(await openItems(ids)).toEqual([IDS.userReviewer]);

    await ask(ids, 4);

    expect(await openItems(ids)).toEqual([IDS.userAuthor]);
    expect(await dueAt(ids)).toBeNull();
    expect((await timers(ids)).map((timer) => timer.status)).toEqual([
      'paused',
      'paused',
      'paused',
    ]);

    // While it waits the tick finds nothing to run.
    harness.clock.at = at(50);
    expect(
      await rows(`select 1 from workflow_timer where step_id = $1 and status = 'pending'`, [
        ids.stepId,
      ]),
    ).toEqual([]);

    await answer(ids, 100);

    expect(await openItems(ids)).toEqual([IDS.userReviewer]);
    expect(await dueAt(ids)).toEqual(at(106));
    expect(await timers(ids)).toEqual([
      { kind: 'reminder', status: 'pending', fire_at: at(101) },
      { kind: 'reminder', status: 'pending', fire_at: at(104) },
      { kind: 'breach', status: 'pending', fire_at: at(106) },
    ]);
    const audited = await rows<{ action: string }>(
      `select action from audit_event where action like 'workflow.clarification%' order by action`,
      [],
    );
    expect(audited.map((row) => row.action)).toEqual([
      'workflow.clarification_answered',
      'workflow.clarification_requested',
    ]);
    // The question's words are on the step and nowhere in the audit chain.
    expect(
      await rows(
        `select 1 from audit_event where to_jsonb(audit_event)::text like '%grid line%'`,
        [],
      ),
    ).toEqual([]);
  });

  it('lets the person who asked decide without an answer, which closes the question', async () => {
    const ids = await submitted();
    await ask(ids, 4);

    harness.clock.at = at(5);
    await inScope(harness, actor.reviewer, (tx) =>
      harness.engine.decide(tx, {
        ...ids,
        actor: actor.reviewer,
        outcome: 'approved',
      }),
    );

    expect(
      await rows('select status, awaiting_since from workflow_step where id = $1', [ids.stepId]),
    ).toEqual([{ status: 'decided', awaiting_since: null }]);
    expect(await timers(ids)).toEqual([]);
    expect(await openItems(ids)).toEqual([]);
    await expect(answer(ids, 6)).rejects.toMatchObject({ status: 409 });
  });

  it('refuses a question that carries an amount, and stores nothing', async () => {
    const ids = await submitted();

    await expect(
      inScope(harness, actor.reviewer, (tx) =>
        harness.engine.requestClarification(tx, {
          ...ids,
          actor: actor.reviewer,
          comment: 'Is the extra AED 450 per square metre?',
        }),
      ),
    ).rejects.toMatchObject({ code: 'MONEY_IN_TEXT' });
    expect(await openItems(ids)).toEqual([IDS.userReviewer]);
  });

  it('refuses a second question past the limit and changes nothing', async () => {
    const ids = await submitted();
    await ask(ids, 1);
    await answer(ids, 2);

    await expect(ask(ids, 3)).rejects.toMatchObject({
      rule: 'CLARIFICATION_LIMIT_REACHED',
      status: 422,
    });
    expect(await openItems(ids)).toEqual([IDS.userReviewer]);
  });

  it('keeps the history append-only in the database, whatever the application sends', async () => {
    const ids = await submitted();
    await ask(ids, 1);

    await expect(
      inScope(harness, actor.author, (tx) =>
        tx.execute(`update workflow_step set clarifications = '[]' where id = '${ids.stepId}'`),
      ),
    ).rejects.toMatchObject({ cause: { message: 'clarifications are append-only' } });
  });
});
