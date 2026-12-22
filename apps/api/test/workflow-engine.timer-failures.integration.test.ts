import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  DueTimerFinder,
  type TimerAlert,
  TimerSweeper,
} from '../src/modules/platform/workflow/index.js';
import { recordTimerFailure } from '../src/modules/platform/workflow/persistence/timer-attempts.js';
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
import {
  DEEMED_TEMPLATE,
  instanceWithTimer,
  publishDeemedTemplate,
  publishSlaTemplate,
  TIMER_TABLES,
} from './support/workflow-timers.js';

let postgres: WorkflowPostgres;
let harness: Harness;
let sweeper: TimerSweeper;

const DAY = 86_400_000;
const failures: TimerAlert[] = [];
const blocked: TimerAlert[] = [];
const withheld: string[] = [];
const parked: TimerAlert[] = [];
/** Records whose lock always fails, so every timer of theirs fails. */
const broken = new Set<string>();
/** Runs once, while that record is being locked. */
const onLock = new Map<string, () => Promise<void>>();

beforeAll(async () => {
  postgres = await startWorkflowPostgres();
  await seedWorld(postgres);
  harness = createHarness(postgres);
  harness.clock.at = new Date(Date.now() - 30 * DAY);
  await publishSlaTemplate(harness);
  await publishDeemedTemplate(harness);
  const lock = harness.module.lockRecord.bind(harness.module);
  vi.spyOn(harness.module, 'lockRecord').mockImplementation(async (tx, record) => {
    if (broken.has(record.id)) {
      throw new TypeError(`no lock for ${record.id}`);
    }
    const hook = onLock.get(record.id);
    onLock.delete(record.id);
    await hook?.();
    await lock(tx, record);
  });
  sweeper = new TimerSweeper(
    new DueTimerFinder(postgres.timerPool),
    harness.database,
    harness.engine,
    {
      failed: (alert) => failures.push(alert),
      parked: (alert) => parked.push(alert),
      blocked: (alert) => blocked.push(alert),
      deemedWithheld: (alert) => withheld.push(alert.timerId),
    },
  );
});

afterAll(async () => {
  await postgres.stop();
});

afterEach(async () => {
  broken.clear();
  onLock.clear();
  failures.length = 0;
  parked.length = 0;
  blocked.length = 0;
  withheld.length = 0;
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

  it('lets its own scope retry a parked timer whose instance has gone out of sight', async () => {
    const recordId = randomUUID();
    harness.module.register(recordId, { recordClass: 'grt', contractId: null });
    await grant(postgres, 'submittal', recordId, IDS.orgContractor);
    await grant(postgres, 'submittal', recordId, IDS.orgConsultant);
    const made = await madeTimer('grt', recordId);
    broken.add(recordId);
    later();
    await passes(8);
    await postgres.adminPool.query(`delete from record_party_grant where record_id = $1`, [
      recordId,
    ]);

    expect(await rowOf(made.timerId)).toMatchObject({ status: 'pending', parked: true });
    expect(await sweeper.retry(scopeFor(actor.author), made.timerId)).toBe(true);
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

/** Passes of the tick with time moving on between them. */
async function passes(count: number): Promise<void> {
  for (let pass = 0; pass < count; pass += 1) {
    await sweeper.sweep(10);
    await elapse();
  }
}

const restoreAccess = async (recordId: string) => {
  await grant(postgres, 'submittal', recordId, IDS.orgContractor);
  await grant(postgres, 'submittal', recordId, IDS.orgConsultant);
};

const eventsOf = async (instanceId: string, type: string) =>
  (
    await postgres.adminPool.query<{ late: number | null }>(
      `select (payload->>'late_by_seconds')::int as late from outbox_event
        where event_type = $1 and payload->>'workflow_instance_id' = $2`,
      [type, instanceId],
    )
  ).rows;

describe('a timer whose scope lost access', () => {
  it('is never parked: one alert, then a try every hour', async () => {
    const hidden = await hiddenTimer();
    later();

    await passes(12);

    expect(await rowOf(hidden.timerId)).toMatchObject({ attempts: 12, parked: false });
    expect(blocked.map((alert) => [alert.timerId, alert.attempts])).toEqual([[hidden.timerId, 8]]);
    expect(failures).toHaveLength(7);
    expect(parked).toEqual([]);
    await sweeper.sweep(10);
    expect(Number((await rowOf(hidden.timerId)).delay)).toBeLessThanOrEqual(3600);
  });

  it('fires on the next try once access returns, and says how late it is', async () => {
    const hidden = await hiddenTimer();
    later();
    await passes(10);

    await restoreAccess(hidden.recordId);

    expect(await sweeper.sweep(10)).toEqual([{ timerId: hidden.timerId, outcome: 'fired' }]);
    const [breach] = await eventsOf(hidden.snapshot.state.id, 'workflow.sla_breached.v1');
    expect(breach?.late).toBeGreaterThan(20 * 86_400);
  });

  it('withholds a deemed acceptance whose moment passed while the step was out of sight', async () => {
    const made = await deemedStepDue({ hoursAgo: 1 });
    await postgres.adminPool.query(`delete from record_party_grant where record_id = $1`, [
      made.recordId,
    ]);
    await passes(1);
    await restoreAccess(made.recordId);

    await expectWithheld(made.instanceId);
  });

  it('has its refusal counted although the party it was created for is suspended', async () => {
    const hidden = await hiddenTimer();
    const setStatus = (status: string) =>
      postgres.adminPool.query(`update participants set status = $1 where organisation_id = $2`, [
        status,
        IDS.orgContractor,
      ]);
    later();
    await setStatus('suspended');
    try {
      await sweeper.sweep(10);
    } finally {
      await setStatus('active');
    }

    expect(await rowOf(hidden.timerId)).toMatchObject({
      attempts: 1,
      last_error_code: 'NO_ACCESS',
    });
  });

  it('is cancelled when its step is closed by someone who still has access', async () => {
    const hidden = await hiddenTimer();
    await grant(postgres, 'submittal', hidden.recordId, IDS.orgConsultant);
    later();
    await passes(2);
    harness.candidates.set('review', [actor.reviewer]);

    await inScope(harness, actor.reviewer, (tx) =>
      harness.engine.decide(tx, {
        actor: actor.reviewer,
        instanceId: hidden.snapshot.state.id,
        stepId: stepByKey(hidden.snapshot.state, 'review').id,
        outcome: 'approved',
      }),
    );

    expect((await rowOf(hidden.timerId)).status).toBe('cancelled');
    expect(await sweeper.sweep(10)).toEqual([]);
  });
});

describe('counting lost access apart from other failures', () => {
  it('does not park a timer for one error after many refusals, only after eight errors', async () => {
    const hidden = await hiddenTimer();
    later();
    await passes(9);
    await restoreAccess(hidden.recordId);
    broken.add(hidden.recordId);

    await passes(1);
    expect(await rowOf(hidden.timerId)).toMatchObject({ parked: false });
    await passes(6);
    expect(await rowOf(hidden.timerId)).toMatchObject({ parked: false });

    await passes(1);
    expect(await rowOf(hidden.timerId)).toMatchObject({ parked: true });
    expect(parked.map((alert) => [alert.timerId, alert.attempts])).toEqual([[hidden.timerId, 8]]);
  });

  it('raises the blocked alert at the eighth refusal, whatever errors came before', async () => {
    const recordId = randomUUID();
    harness.module.register(recordId, { recordClass: 'grt', contractId: null });
    await restoreAccess(recordId);
    const made = await madeTimer('grt', recordId);
    broken.add(recordId);
    later();
    await passes(7);
    await postgres.adminPool.query(`delete from record_party_grant where record_id = $1`, [
      recordId,
    ]);

    await passes(7);
    expect(blocked).toEqual([]);
    await passes(2);

    expect(blocked.map((alert) => [alert.timerId, alert.attempts])).toEqual([[made.timerId, 8]]);
    expect(await rowOf(made.timerId)).toMatchObject({ parked: false });
  });

  it('raises the blocked alert once when two ticks try at the limit', async () => {
    const hidden = await hiddenTimer();
    later();
    await passes(7);

    await Promise.all([sweeper.sweep(10), sweeper.sweep(10)]);

    expect(blocked.map((alert) => alert.timerId)).toEqual([hidden.timerId]);
  });

  it('keeps waiting at most an hour after thousands of refusals', async () => {
    const hidden = await hiddenTimer();
    await postgres.adminPool.query(
      `update workflow_timer_attempt set attempts = 2000 where timer_id = $1`,
      [hidden.timerId],
    );
    later();

    await sweeper.sweep(10);

    expect(await rowOf(hidden.timerId)).toMatchObject({ attempts: 2001 });
    expect(Number((await rowOf(hidden.timerId)).delay)).toBeLessThanOrEqual(3600);
  });
});

describe('a refusal that could not be recorded', () => {
  const failRecording = () =>
    postgres.adminPool.query(`
      create function test_refuse_count() returns trigger language plpgsql as
        $$ begin raise exception 'the count cannot be stored'; end $$;
      create trigger zz_test_refuse_count before update on workflow_timer_attempt
        for each row execute function test_refuse_count()`);
  const restoreRecording = () =>
    postgres.adminPool.query(`
      drop trigger if exists zz_test_refuse_count on workflow_timer_attempt;
      drop function if exists test_refuse_count`);

  afterEach(restoreRecording);

  it('still withholds the deemed outcome once access and the database are back', async () => {
    const made = await deemedStepDue({ hoursAgo: 1 });
    await postgres.adminPool.query(`delete from record_party_grant where record_id = $1`, [
      made.recordId,
    ]);
    await failRecording();
    await sweeper.sweep(10);
    await restoreRecording();
    await restoreAccess(made.recordId);

    await expectWithheld(made.instanceId);
  });

  it('is remembered through a try that found the instance busy', async () => {
    const made = await deemedStepDue({ hoursAgo: 1 });
    await postgres.adminPool.query(`delete from record_party_grant where record_id = $1`, [
      made.recordId,
    ]);
    await failRecording();
    await sweeper.sweep(10);
    await restoreRecording();
    await restoreAccess(made.recordId);
    const holder = await postgres.adminPool.connect();
    try {
      await holder.query('begin');
      await holder.query(`select 1 from grt_workflow_instance where id = $1 for update`, [
        made.instanceId,
      ]);
      const busy = await sweeper.sweep(10);
      expect(busy.map((result) => 'outcome' in result && result.outcome)).toEqual(['busy', 'busy']);
    } finally {
      await holder.query('rollback');
      holder.release();
    }

    await expectWithheld(made.instanceId);
  });

  it('is seen when it was recorded after the timer was listed', async () => {
    const made = await deemedStepDue({ hoursAgo: 1 });
    // As another tick would, between this tick's list and its decision.
    onLock.set(made.recordId, async () => {
      await postgres.adminPool.query(
        `update workflow_timer_attempt set access_lost_at = now()
          where timer_id in (select id from grt_workflow_timer where instance_id = $1)`,
        [made.instanceId],
      );
    });

    await expectWithheld(made.instanceId);
  });

  it('is kept on a timer that is already parked', async () => {
    const stuck = await brokenTimer();
    later();
    await passes(8);

    await harness.database.withScope(scopeFor(actor.author), (tx) =>
      recordTimerFailure(tx, stuck.timerId, 'NO_ACCESS'),
    );

    const { rows } = await postgres.adminPool.query(
      `select attempts, parked_at is not null as parked, access_lost_at is not null as lost
         from workflow_timer_attempt where timer_id = $1`,
      [stuck.timerId],
    );
    expect(rows).toEqual([{ attempts: 8, parked: true, lost: true }]);
  });
});

/** A GRT step whose deemed moment passed `hoursAgo` hours before now (deemed is 4 days after submit). */
async function deemedStepDue({ hoursAgo }: { hoursAgo: number }) {
  const recordId = randomUUID();
  harness.module.register(recordId, { recordClass: 'grt', contractId: null });
  await restoreAccess(recordId);
  harness.clock.at = new Date(Date.now() - 4 * DAY - hoursAgo * 3600_000);
  const submitted = await inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: recordId },
      templateKey: DEEMED_TEMPLATE,
      factsPublic: {},
    }),
  );
  later();
  return { recordId, instanceId: submitted.state.id };
}

/** Sweeps and checks that nothing was decided and everything that must say so does. */
async function expectWithheld(instanceId: string): Promise<void> {
  const results = await sweeper.sweep(10);

  expect(results.map((result) => 'outcome' in result && result.outcome)).toContain(
    'deemed_withheld',
  );
  expect(withheld).toHaveLength(1);
  const step = await postgres.adminPool.query(
    `select status, breach_level > 0 as overdue, deemed_withheld_at is not null as marked
       from grt_workflow_step where instance_id = $1`,
    [instanceId],
  );
  expect(step.rows).toEqual([{ status: 'open', overdue: true, marked: true }]);
  const audit = await postgres.adminPool.query(
    `select 1 from audit_event where record_id = $1 and action = 'workflow.deemed_withheld'`,
    [instanceId],
  );
  expect(audit.rows).toHaveLength(1);
  expect(await eventsOf(instanceId, 'workflow.step_deemed_withheld.v1')).toHaveLength(1);
}

describe('a deemed acceptance that the tick reaches late', () => {
  it('is granted when less than a day late, with the lateness on the record', async () => {
    const made = await deemedStepDue({ hoursAgo: 23 });

    await sweeper.sweep(10);

    const [decided] = await eventsOf(made.instanceId, 'workflow.step_decided.v1');
    expect(decided?.late).toBeGreaterThan(22 * 3600);
    expect(withheld).toEqual([]);
  });

  it('is withheld when the tick was down for more than a day', async () => {
    const made = await deemedStepDue({ hoursAgo: 25 });

    await expectWithheld(made.instanceId);
  });

  it('is withheld when its timer was parked for more than a day', async () => {
    const made = await deemedStepDue({ hoursAgo: 25 });
    broken.add(made.recordId);
    await passes(8);
    broken.clear();
    const timers = await postgres.adminPool.query<{ id: string }>(
      `select t.id from grt_workflow_timer t where t.instance_id = $1`,
      [made.instanceId],
    );
    for (const timer of timers.rows) {
      await sweeper.retry(scopeFor(actor.author), timer.id);
    }

    await expectWithheld(made.instanceId);
  });
});
