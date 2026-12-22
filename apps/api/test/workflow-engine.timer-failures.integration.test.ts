import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  DueTimerFinder,
  type TimerAlert,
  TimerSweeper,
} from '../src/modules/platform/workflow/index.js';
import {
  actor,
  createHarness,
  grant,
  type Harness,
  IDS,
  inScope,
  only,
  scopeFor,
  seedWorld,
  stepByKey,
} from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';
import { instanceWithTimer, publishSlaTemplate, TIMER_TABLES } from './support/workflow-timers.js';

let postgres: WorkflowPostgres;
let harness: Harness;
let sweeper: TimerSweeper;

const DAY = 86_400_000;
const failures: TimerAlert[] = [];
const parked: TimerAlert[] = [];
/** Records whose lock always fails, so every timer of theirs fails. */
const broken = new Set<string>();

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  harness.clock.at = new Date(Date.now() - 30 * DAY);
  await publishSlaTemplate(harness);
  const lock = harness.module.lockRecord.bind(harness.module);
  vi.spyOn(harness.module, 'lockRecord').mockImplementation(async (tx, record) => {
    if (broken.has(record.id)) {
      throw new TypeError(`no lock for ${record.id}`);
    }
    await lock(tx, record);
  });
  sweeper = new TimerSweeper(
    new DueTimerFinder(postgres.timerPool),
    harness.database,
    harness.engine,
    {
      failed: (alert) => failures.push(alert),
      parked: (alert) => parked.push(alert),
    },
  );
});

afterAll(async () => {
  await postgres.stop();
});

afterEach(async () => {
  broken.clear();
  failures.length = 0;
  parked.length = 0;
  harness.clock.at = new Date(Date.now() - 30 * DAY);
  await postgres.adminPool.query(`delete from ${TIMER_TABLES.grt}`);
  await postgres.adminPool.query(`delete from ${TIMER_TABLES.wsh}`);
});

/** One instance with one breach timer, `daysAgo` days before the others' clock. */
async function madeTimer(recordClass: 'wsh' | 'grt' = 'wsh', recordId: string = randomUUID()) {
  const made = await instanceWithTimer(postgres, harness, recordClass, recordId);
  harness.clock.at = new Date(harness.clock.at.getTime() + 3600_000);
  return made;
}

async function brokenTimer() {
  const recordId = randomUUID();
  const made = await madeTimer('wsh', recordId);
  broken.add(recordId);
  return made;
}

/** A GRT timer whose grants are withdrawn after it was scheduled. */
async function hiddenTimer() {
  const recordId = randomUUID();
  harness.module.register(recordId, { recordClass: 'grt', contractId: null });
  await grant(postgres, 'submittal', recordId, IDS.orgContractor);
  await grant(postgres, 'submittal', recordId, IDS.orgConsultant);
  const made = await madeTimer('grt', recordId);
  await postgres.adminPool.query(`delete from record_party_grant where record_id = $1`, [recordId]);
  return made;
}

/** Lets the sweep run late enough for every breach timer to be due. */
const later = (): void => {
  harness.clock.at = new Date(Date.now() - 1000);
};

const rowOf = async (timerId: string) =>
  only(
    (
      await postgres.adminPool.query<{
        status: string;
        attempts: number;
        parked: boolean;
        last_error_code: string | null;
        delay: string;
      }>(
        `select t.status, a.attempts, a.parked_at is not null as parked, a.last_error_code,
                round(extract(epoch from a.next_attempt_at - now())) as delay
           from workflow_timer_all t join workflow_timer_attempt a on a.timer_id = t.id
          where t.id = $1`,
        [timerId],
      )
    ).rows,
  );

/** Brings every waiting retry forward, as time passing would. */
const elapse = () =>
  postgres.adminPool.query(
    `update workflow_timer_attempt set next_attempt_at = now() - interval '1 second' where next_attempt_at is not null`,
  );

describe('a timer that keeps failing', () => {
  it('does not hold up the timers behind it, however many fail or are out of sight', async () => {
    const stuck = [await brokenTimer(), await hiddenTimer(), await hiddenTimer()];
    const healthy = await madeTimer();
    later();

    await sweeper.sweep(2);
    const second = await sweeper.sweep(2);

    expect(second).toContainEqual({ timerId: healthy.timerId, outcome: 'fired' });
    expect(failures.map((alert) => [alert.timerId, alert.errorCode]).sort()).toEqual(
      stuck.map((made, index) => [made.timerId, index === 0 ? 'TypeError' : 'NO_ACCESS']).sort(),
    );
  });

  it('waits longer after each failure and records only an error code', async () => {
    const stuck = await brokenTimer();
    later();

    await sweeper.sweep(10);
    const first = await rowOf(stuck.timerId);
    expect(await sweeper.sweep(10)).toEqual([]);
    await elapse();
    await sweeper.sweep(10);
    const second = await rowOf(stuck.timerId);

    expect([first.attempts, second.attempts]).toEqual([1, 2]);
    expect(Number(first.delay)).toBeGreaterThanOrEqual(55);
    expect(Number(second.delay)).toBeGreaterThanOrEqual(115);
    expect(second.last_error_code).toBe('UNEXPECTED');
    expect(second).toMatchObject({ status: 'pending', parked: false });
  });

  it('is parked after the limit with an alert, and fires once retried', async () => {
    const stuck = await brokenTimer();
    later();
    for (let pass = 0; pass < 8; pass += 1) {
      await sweeper.sweep(10);
      await elapse();
    }

    expect(await rowOf(stuck.timerId)).toMatchObject({
      status: 'pending',
      parked: true,
      attempts: 8,
    });
    expect(parked).toEqual([
      {
        timerId: stuck.timerId,
        tenantId: IDS.tenantA,
        projectId: IDS.projectA1,
        attempts: 8,
        errorCode: 'TypeError',
      },
    ]);
    expect(await sweeper.sweep(10)).toEqual([]);

    broken.clear();
    expect(await sweeper.retry(scopeFor(actor.author), stuck.timerId)).toBe(true);
    expect(await sweeper.sweep(10)).toEqual([{ timerId: stuck.timerId, outcome: 'fired' }]);
    expect(await sweeper.retry(scopeFor(actor.author), stuck.timerId)).toBe(false);
  });

  it('counts a timer whose scope lost sight of the instance as a failure', async () => {
    const hidden = await hiddenTimer();
    later();

    await sweeper.sweep(10);

    expect(await rowOf(hidden.timerId)).toMatchObject({
      attempts: 1,
      last_error_code: 'NO_ACCESS',
    });
  });

  it('lets its own scope park and retry a timer whose instance is out of sight', async () => {
    const hidden = await hiddenTimer();
    later();
    for (let pass = 0; pass < 8; pass += 1) {
      await sweeper.sweep(10);
      await elapse();
    }

    expect(await rowOf(hidden.timerId)).toMatchObject({
      status: 'pending',
      parked: true,
      attempts: 8,
    });
    expect(await sweeper.retry(scopeFor(actor.author), hidden.timerId)).toBe(true);
  });

  it('is cancelled, not left parked, when its step is decided', async () => {
    const made = await brokenTimer();
    later();
    for (let pass = 0; pass < 8; pass += 1) {
      await sweeper.sweep(10);
      await elapse();
    }
    broken.clear();

    await inScope(harness, actor.reviewer, (tx) =>
      harness.engine.decide(tx, {
        actor: actor.reviewer,
        instanceId: made.snapshot.state.id,
        stepId: stepByKey(made.snapshot.state, 'review').id,
        outcome: 'approved',
      }),
    );

    expect(await rowOf(made.timerId)).toMatchObject({ status: 'cancelled' });
    await expect(
      inScope(harness, actor.reviewer, (tx) =>
        tx.execute(sql`update workflow_timer set status = 'pending' where id = ${made.timerId}`),
      ),
    ).rejects.toHaveProperty('cause.constraint', 'workflow_timer_parent_open');
  });
});
