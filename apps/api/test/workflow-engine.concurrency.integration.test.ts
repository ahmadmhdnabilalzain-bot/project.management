import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  definition,
  group,
  serial,
  step,
} from '../src/modules/platform/workflow/domain/fixtures.js';
import {
  actor,
  only,
  stepAt,
  stepByKey,
  createHarness,
  type Harness,
  inScope,
  publishTemplate,
  seedWorld,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';

let postgres: WorkflowPostgres;
let harness: Harness;

const SINGLE = 'wf.concurrency.single';
const PAIR = 'wf.concurrency.pair';
const DEADLOCK = '40P01';
const ROUNDS = 25;

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres, { poolMax: 20 });
  await publishTemplate(harness, SINGLE, definition(serial(step('review'))));
  await publishTemplate(harness, PAIR, definition([group('all', step('left'), step('right'))]));
});

afterAll(async () => {
  await postgres.stop();
});

const submit = (templateKey: string) =>
  inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: randomUUID() },
      templateKey,
      factsPublic: {},
    }),
  );

/** A deadlock is a Postgres error, possibly wrapped by the driver layer: look at the code and the message. */
const isDeadlock = (reason: unknown): boolean => {
  const error = reason as
    { code?: string; cause?: { code?: string }; message?: string } | undefined;
  return (
    error?.code === DEADLOCK ||
    error?.cause?.code === DEADLOCK ||
    /deadlock detected/i.test(error?.message ?? '')
  );
};

describe('concurrent commands on one workflow', () => {
  it('lets exactly one of two simultaneous decisions on a step win', async () => {
    harness.candidates.set('review', [actor.reviewer, actor.reviewer2]);
    const { state } = await submit(SINGLE);
    const target = stepAt(state, 0);

    const results = await Promise.allSettled(
      [actor.reviewer, actor.reviewer2].map((who) =>
        inScope(harness, who, (tx) =>
          harness.engine.decide(tx, {
            actor: who,
            instanceId: state.id,
            stepId: target.id,
            outcome: 'approved',
          }),
        ),
      ),
    );

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const loser = results.find((r) => r.status === 'rejected');
    expect(loser).toMatchObject({ reason: { code: 'STEP_NOT_OPEN', status: 409 } });
    const rows = await postgres.adminPool.query<{ n: string }>(
      `select count(*) as n from workflow_decision where step_id = $1`,
      [target.id],
    );
    expect(only(rows.rows).n).toBe('1');
  });

  it('never deadlocks a decision against a recall, and exactly one of them wins every round', async () => {
    harness.candidates.set('review', [actor.reviewer]);
    let decideWon = 0;
    let recallWon = 0;
    for (let round = 0; round < ROUNDS; round += 1) {
      const { state } = await submit(SINGLE);
      const target = stepAt(state, 0);
      const [decided, recalled] = await Promise.allSettled([
        inScope(harness, actor.reviewer, (tx) =>
          harness.engine.decide(tx, {
            actor: actor.reviewer,
            instanceId: state.id,
            stepId: target.id,
            outcome: 'approved',
          }),
        ),
        inScope(harness, actor.author, (tx) =>
          harness.engine.recall(tx, { actor: actor.author, instanceId: state.id }),
        ),
      ]);

      for (const outcome of [decided, recalled]) {
        if (outcome.status === 'rejected') {
          expect(isDeadlock(outcome.reason), `round ${String(round)} deadlocked`).toBe(false);
        }
      }
      expect([decided.status, recalled.status].filter((s) => s === 'fulfilled')).toHaveLength(1);
      if (decided.status === 'fulfilled') {
        decideWon += 1;
        expect(recalled).toMatchObject({
          status: 'rejected',
          reason: { code: 'RECALL_NOT_ALLOWED' },
        });
      } else {
        recallWon += 1;
        expect(decided).toMatchObject({ status: 'rejected', reason: { code: 'STEP_NOT_OPEN' } });
      }
    }
    expect(decideWon + recallWon).toBe(ROUNDS);
  });

  it('serialises two decisions of one all-join group without losing either', async () => {
    harness.candidates.set('left', [actor.reviewer]);
    harness.candidates.set('right', [actor.reviewer2]);
    const { state } = await submit(PAIR);
    const [left, right] = [stepByKey(state, 'left'), stepByKey(state, 'right')];

    const results = await Promise.allSettled([
      inScope(harness, actor.reviewer, (tx) =>
        harness.engine.decide(tx, {
          actor: actor.reviewer,
          instanceId: state.id,
          stepId: left.id,
          outcome: 'approved',
        }),
      ),
      inScope(harness, actor.reviewer2, (tx) =>
        harness.engine.decide(tx, {
          actor: actor.reviewer2,
          instanceId: state.id,
          stepId: right.id,
          outcome: 'approved',
        }),
      ),
    ]);

    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    const final = await inScope(harness, actor.reviewer, (tx) => harness.engine.get(tx, state.id));
    expect(final.state.status).toBe('closed');
    expect(final.state.closeOutcome).toBe('approved');
    expect(final.state.rowVersion).toBeGreaterThan(state.rowVersion);
  });

  it('rejects a command whose instance version is stale, and changes nothing', async () => {
    harness.candidates.set('review', [actor.reviewer]);
    const { state } = await submit(SINGLE);
    await expect(
      inScope(harness, actor.author, (tx) =>
        harness.engine.recall(tx, {
          actor: actor.author,
          instanceId: state.id,
          expectedRowVersion: state.rowVersion + 9,
        }),
      ),
    ).rejects.toMatchObject({ code: 'STALE_VERSION', status: 409 });
    const after = await inScope(harness, actor.author, (tx) => harness.engine.get(tx, state.id));
    expect(after.state.status).toBe('open');
  });
});
