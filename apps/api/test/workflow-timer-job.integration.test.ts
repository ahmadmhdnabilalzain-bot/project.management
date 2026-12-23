/**
 * The timer tick as the worker runs it: real PostgreSQL, the real `pm_timer` and `pm_app` logins,
 * a real Valkey under the scheduler. The record module is the test's own, registered as a real one
 * is, because no module on main has a record type on the engine yet.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { timerSweepRun } from '../src/modules/platform/workflow/timer-sweep.job.js';
import { recordingLogger } from './events/support.js';
import {
  RECORD_DETAIL,
  allFired,
  broken,
  context,
  effectsOf,
  harness,
  jobRun,
  overdue,
  postgres,
  startWorker,
  statusOf,
  urlFor,
  useTimerJobFixture,
} from './support/workflow-timer-job.js';

useTimerJobFixture();

describe('the workflow timer job', () => {
  it('fires a due timer in the worker, listed as pm_timer and fired as pm_app', async () => {
    const { timerId, snapshot } = await overdue();

    const worker = await startWorker();
    await allFired([timerId]);
    const ready = await fetch(`http://127.0.0.1:${String(worker.healthPort)}/readyz`);
    expect(await ready.text()).toContain('timerDatabase');

    await expect(effectsOf(snapshot.state.id)).resolves.toEqual({
      audited: 1,
      announced: 1,
    });
  });

  it('fires each timer once with two workers running', async () => {
    const made = [];
    for (let index = 0; index < 5; index += 1) {
      made.push(await overdue());
    }

    await Promise.all([startWorker(), startWorker()]);
    await allFired(made.map(({ timerId }) => timerId));

    for (const { snapshot } of made) {
      await expect(effectsOf(snapshot.state.id)).resolves.toEqual({
        audited: 1,
        announced: 1,
      });
    }
  });

  it('fires once even when two runs list the same timer before either fires it', async () => {
    const { timerId, snapshot } = await overdue();
    let arrived = 0;
    let release = (): void => undefined;
    const both = new Promise<void>((resolve) => {
      release = resolve;
    });
    harness.module.beforeLock = async () => {
      arrived += 1;
      if (arrived === 2) {
        release();
      }
      await both;
    };

    const runs = await Promise.all([jobRun()(context()), jobRun()(context())]);

    expect(runs.map((run) => run['fired']).sort()).toEqual([0, 1]);
    await expect(statusOf(timerId)).resolves.toBe('fired');
    await expect(effectsOf(snapshot.state.id)).resolves.toEqual({
      audited: 1,
      announced: 1,
    });
  });

  it('fires the healthy timer beside a failing one, retries it to the limit and says so', async () => {
    const failingRecord = randomUUID();
    const failing = await overdue(failingRecord);
    const healthy = await overdue();
    broken.add(failingRecord);
    const logger = recordingLogger();
    const run = jobRun(logger);

    await expect(run(context())).resolves.toMatchObject({ examined: 2, fired: 1, failed: 1 });
    await expect(statusOf(healthy.timerId)).resolves.toBe('fired');
    // It waits before the next try.
    await expect(run(context())).resolves.toMatchObject({ examined: 0 });
    for (let attempt = 2; attempt <= 8; attempt += 1) {
      await postgres.adminPool.query(
        `update workflow_timer_attempt set next_attempt_at = now() - interval '1 second'
          where timer_id = $1`,
        [failing.timerId],
      );
      await expect(run(context())).resolves.toMatchObject({ failed: 1 });
    }

    await expect(run(context())).resolves.toMatchObject({ examined: 0 });
    await expect(statusOf(failing.timerId)).resolves.toBe('pending');
    const parked = logger.lines.filter((line) => line.includes('workflow.timer_parked'));
    expect(parked).toHaveLength(1);
    expect(parked[0]).toContain(failing.timerId);
    expect(logger.lines.join('\n')).not.toContain(RECORD_DETAIL);
  });

  it('works off a backlog one batch at a time', async () => {
    const made = [await overdue(), await overdue(), await overdue()];
    const batches: number[] = [];
    const run = timerSweepRun(
      {
        sweep: (limit) => {
          batches.push(limit);
          return Promise.resolve(
            made.slice(0, limit).map(({ timerId }) => ({ timerId, outcome: 'fired' as const })),
          );
        },
      },
      2,
    );

    await expect(run(context())).resolves.toMatchObject({ examined: 2, more: 1 });
    expect(batches).toEqual([2]);
    // The shipped job takes what is there and says that nothing is left over.
    await expect(jobRun()(context())).resolves.toMatchObject({ fired: 3, more: 0 });
  });

  it('stops between two timers when the process is asked to stop', async () => {
    const made = [await overdue(), await overdue()];
    const stopping = new AbortController();
    harness.module.beforeLock = () => {
      stopping.abort();
      return Promise.resolve();
    };

    await expect(jobRun()({ ...context(), signal: stopping.signal })).resolves.toMatchObject({
      examined: 1,
      fired: 1,
    });
    const statuses = await Promise.all(made.map(({ timerId }) => statusOf(timerId)));
    expect(statuses.sort()).toEqual(['fired', 'pending']);
  });

  it('leaves every deadline waiting while it is switched off', async () => {
    const { timerId } = await overdue();

    const worker = await startWorker({ WORKFLOW_TIMERS: 'off' });
    await new Promise((resolve) => setTimeout(resolve, 600));

    await expect(statusOf(timerId)).resolves.toBe('pending');
    const ready = await fetch(`http://127.0.0.1:${String(worker.healthPort)}/readyz`);
    expect(await ready.text()).not.toContain('timerDatabase');
  });

  it.each([
    ['the runtime login', 'pm_app', 'is not the workflow timer role'],
    ['the relay login', 'pm_relay', 'is not the workflow timer role'],
  ])('refuses to start with %s for the timers', async (_label, role, reason) => {
    await expect(startWorker({ WORKFLOW_TIMER_DATABASE_URL: urlFor(role) })).rejects.toMatchObject({
      code: 'PRIVILEGED_RUNTIME_ROLE',
      reasons: expect.arrayContaining([reason]) as unknown,
    });
  });

  it('refuses a timer login that holds another role as well', async () => {
    await postgres.adminPool.query(
      `create role t_wide_timer login password 't_wide_timer_dev' in role pm_timer, pm_app`,
    );

    await expect(
      startWorker({ WORKFLOW_TIMER_DATABASE_URL: urlFor('t_wide_timer') }),
    ).rejects.toMatchObject({
      code: 'PRIVILEGED_RUNTIME_ROLE',
      reasons: ['also holds another role besides pm_timer'],
    });
  });

  it("refuses to start when the timer login is the worker's own", async () => {
    await expect(startWorker({ DATABASE_URL: urlFor('pm_timer') })).rejects.toMatchObject({
      code: 'PRIVILEGED_RUNTIME_ROLE',
      reasons: ['is the workflow timer role or a member of it'],
    });
  });
});
