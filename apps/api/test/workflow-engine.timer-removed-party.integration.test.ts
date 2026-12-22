import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DueTimerFinder, TimerSweeper } from '../src/modules/platform/workflow/index.js';
import {
  actor,
  createHarness,
  grant,
  type Harness,
  IDS,
  inScope,
  only,
  seedWorld,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';
import { DEEMED_TEMPLATE, publishDeemedTemplate } from './support/workflow-timers.js';

// From the removal of a party to the timer it left open: the database takes the grant away, the
// tick is refused, and no deemed outcome is recorded late against or for the removed party.

let postgres: WorkflowPostgres;
let harness: Harness;
let sweeper: TimerSweeper;

const DAY = 86_400_000;
const withheld: string[] = [];

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  harness.clock.at = new Date(Date.now() - 30 * DAY);
  await publishDeemedTemplate(harness);
  sweeper = new TimerSweeper(
    new DueTimerFinder(postgres.timerPool),
    harness.database,
    harness.engine,
    {
      failed: () => undefined,
      parked: () => undefined,
      blocked: () => undefined,
      deemedWithheld: (alert) => withheld.push(alert.timerId),
    },
  );
});

afterAll(async () => {
  await postgres.stop();
});

const setStatus = (status: 'active' | 'removed') =>
  postgres.adminPool.query(
    `update participants set status = $1 where organisation_id = $2 and project_id = $3`,
    [status, IDS.orgContractor, IDS.projectA1],
  );

const grantsOn = async (recordId: string): Promise<number> =>
  (
    await postgres.adminPool.query(
      `select 1 from record_party_grant where record_id = $1 and org_id = $2`,
      [recordId, IDS.orgContractor],
    )
  ).rows.length;

const timersOf = async (instanceId: string) =>
  (
    await postgres.adminPool.query<{ id: string; status: string; error: string | null }>(
      `select t.id, t.status, a.last_error_code as error
         from workflow_timer_all t left join workflow_timer_attempt a on a.timer_id = t.id
        where t.instance_id = $1`,
      [instanceId],
    )
  ).rows;

const instanceOf = async (instanceId: string) =>
  only(
    (
      await postgres.adminPool.query<{ status: string; close_outcome: string | null }>(
        `select status, close_outcome from grt_workflow_instance where id = $1`,
        [instanceId],
      )
    ).rows,
  );

/** Outcomes of one instance's timers in this pass, sorted: the fire order is not under test. */
const sweepOutcomes = async (timerIds: readonly string[]): Promise<string[]> =>
  (await sweeper.sweep(1000))
    .filter((result) => timerIds.includes(result.timerId))
    .map((result) => ('outcome' in result ? result.outcome : 'error'))
    .sort();

describe('a party removed while its step has open timers', () => {
  it('loses its grant, blocks the timers, and gets no late deemed outcome once added again', async () => {
    const recordId = randomUUID();
    harness.module.register(recordId, { recordClass: 'grt', contractId: null });
    await grant(postgres, 'submittal', recordId, IDS.orgContractor);
    const { state } = await inScope(harness, actor.author, (tx) =>
      harness.engine.submit(tx, {
        actor: actor.author,
        record: { type: 'submittal', id: recordId },
        templateKey: DEEMED_TEMPLATE,
        factsPublic: {},
      }),
    );
    const timerIds = (await timersOf(state.id)).map((timer) => timer.id);
    expect(timerIds).toHaveLength(2);

    await setStatus('removed');
    expect(await grantsOn(recordId)).toBe(0);
    harness.clock.at = new Date(Date.now() - 1000);

    expect(await sweepOutcomes(timerIds)).toEqual(['no_access', 'no_access']);
    expect((await timersOf(state.id)).map(({ status, error }) => ({ status, error }))).toEqual([
      { status: 'pending', error: 'NO_ACCESS' },
      { status: 'pending', error: 'NO_ACCESS' },
    ]);
    expect(await instanceOf(state.id)).toEqual({ status: 'open', close_outcome: null });

    // Added again, the party starts with no grant; it is granted anew and the retry comes due.
    await setStatus('active');
    expect(await grantsOn(recordId)).toBe(0);
    await grant(postgres, 'submittal', recordId, IDS.orgContractor);
    await postgres.adminPool.query(`update workflow_timer_attempt set next_attempt_at = now()`);

    expect(await sweepOutcomes(timerIds)).toEqual(['deemed_withheld', 'fired']);
    expect(withheld).toHaveLength(1);
    expect(await instanceOf(state.id)).toEqual({ status: 'open', close_outcome: null });
  });
});
