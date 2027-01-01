import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DUE_TIMERS_SQL } from '../src/modules/platform/workflow/persistence/due-timers.js';
import { DueTimerFinder, TimerSweeper } from '../src/modules/platform/workflow/index.js';
import {
  createHarness,
  grant,
  type Harness,
  IDS,
  joinContract,
  seedWorld,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';
import { instanceWithTimer, publishSlaTemplate, TIMER_TABLES } from './support/workflow-timers.js';

/** The tick's queue over the three timer tables: its plan, its order and two ticks at once. */
let postgres: WorkflowPostgres;
let harness: Harness;
const DAY = 86_400_000;
const made: Record<string, Awaited<ReturnType<typeof instanceWithTimer>>> = {};

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  harness.clock.at = new Date(Date.now() - 30 * DAY);
  await publishSlaTemplate(harness);
  await joinContract(postgres, IDS.participantContractor);
  for (const recordClass of ['wsh', 'grt', 'con'] as const) {
    const recordId = randomUUID();
    harness.module.register(recordId, {
      recordClass,
      contractId: recordClass === 'con' ? IDS.contract : null,
    });
    if (recordClass === 'grt') {
      await grant(postgres, 'submittal', recordId, IDS.orgContractor);
    }
    made[recordClass] = await instanceWithTimer(postgres, harness, recordClass, recordId);
    // An hour apart, so the three fall due in a known order.
    harness.clock.at = new Date(harness.clock.at.getTime() + 3_600_000);
  }
  harness.clock.at = new Date(Date.now() - 1000);
});

afterAll(async () => {
  await postgres.stop();
});

const idOf = (recordClass: string): string => made[recordClass]?.timerId ?? '';

describe('the queue of due timers', () => {
  it('lists every class in the order the timers fell due, a retried one by its retry time', async () => {
    await postgres.adminPool.query(
      `update workflow_timer_attempt set next_attempt_at = now() - interval '1 second' where timer_id = $1`,
      [idOf('wsh')],
    );

    const due = await new DueTimerFinder(postgres.timerPool).findDue(10);

    expect(due.map((timer) => timer.timerId)).toEqual([idOf('grt'), idOf('con'), idOf('wsh')]);
    expect((await new DueTimerFinder(postgres.timerPool).findDue(1)).length).toBe(1);
  });

  it('fires each timer once when two ticks run at the same time', async () => {
    const sweeper = () =>
      new TimerSweeper(new DueTimerFinder(postgres.timerPool), harness.database, harness.engine, {
        failed: () => undefined,
        parked: () => undefined,
        blocked: () => undefined,
        deemedWithheld: () => undefined,
      });

    const passes = await Promise.all([sweeper().sweep(10), sweeper().sweep(10)]);

    const fired = passes
      .flat()
      .flatMap((result) =>
        'outcome' in result && result.outcome === 'fired' ? [result.timerId] : [],
      );
    expect(fired.sort()).toEqual([idOf('wsh'), idOf('grt'), idOf('con')].sort());
  });

  it('reads the queue from the indexes, scanning no timer table', async () => {
    // A long history of finished timers in every table, as a running installation has.
    for (const [recordClass, table] of Object.entries(TIMER_TABLES)) {
      const columns =
        recordClass === 'grt'
          ? ', record_type, record_id'
          : recordClass === 'con'
            ? ', contract_id'
            : '';
      await postgres.adminPool.query(
        `insert into ${table} (tenant_id, project_id, instance_id, step_id, kind, level, fire_at, status, party_org_id, participant_id${columns})
         select tenant_id, project_id, instance_id, step_id, 'reminder', history.n, now() - interval '1 day', 'cancelled', party_org_id, participant_id${columns}
           from ${table}, generate_series(1, 3000) as history(n)`,
      );
    }
    await postgres.adminPool.query('analyze');

    const { rows } = await postgres.timerPool.query<{ 'QUERY PLAN': string }>(
      `explain ${DUE_TIMERS_SQL}`,
      [100, ['ncr']],
    );
    const plan = rows.map((row) => row['QUERY PLAN']).join('\n');
    if (process.env['SHOW_PLAN'] !== undefined) {
      process.stdout.write(`${plan}\n`);
    }

    expect(plan).not.toMatch(/Seq Scan on \w*timer/);
    for (const index of [
      'workflow_timer_due_idx',
      'grt_workflow_timer_due_idx',
      'con_workflow_timer_due_idx',
    ]) {
      expect(plan).toContain(index);
    }
  });
});
