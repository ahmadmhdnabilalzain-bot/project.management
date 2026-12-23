/**
 * What the timer job must not do: grant a deemed outcome after a restore, judge a deadline by the
 * worker's clock, or be held up by a switched-off module; and what shows that it stands still.
 */
import { randomUUID } from 'node:crypto';
import { metrics } from '@opentelemetry/api';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadWorkerConfig } from '../src/config/process-config.js';
import { WorkflowHookError } from '../src/modules/platform/workflow/hook-error.js';
import { ModuleDisabledError } from '../src/platform/modules/module-disabled.error.js';
import { timerSweepRun } from '../src/modules/platform/workflow/timer-sweep.job.js';
import { systemClock } from '../src/platform/events/clock.js';
import { startWorkerProcess } from '../src/processes/worker-process.js';
import { recordingLogger, waitFor } from './events/support.js';
import { actor, inScope, only, scopeFor } from './support/workflow-harness.js';
import {
  DAY,
  HOUR,
  context,
  environment,
  harness,
  jobRun,
  overdue,
  postgres,
  registryWithOff,
  running,
  startWorker,
  statusOf,
  timerPool,
  useTimerJobFixture,
} from './support/workflow-timer-job.js';
import { DEEMED_TEMPLATE, SLA_TEMPLATE } from './support/workflow-timers.js';

useTimerJobFixture();

/** A deemed timer that fell due `lateMs` ago. */
async function deemedDue(lateMs: number) {
  // Due after two days, deemed two days later: the test calendar counts every day.
  harness.clock.at = new Date(Date.now() - 4 * DAY - lateMs);
  const snapshot = await inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'submittal', id: randomUUID() },
      templateKey: DEEMED_TEMPLATE,
      factsPublic: {},
    }),
  );
  const timer = only(
    (
      await postgres.adminPool.query<{ id: string; fire_at: Date }>(
        `select id, fire_at from workflow_timer where instance_id = $1 and kind = 'deemed'`,
        [snapshot.state.id],
      )
    ).rows,
  );
  // The breach of the same step is not what these tests are about.
  await postgres.adminPool.query(
    `delete from workflow_timer where instance_id = $1 and kind <> 'deemed'`,
    [snapshot.state.id],
  );
  return { instanceId: snapshot.state.id, timerId: timer.id, fireAt: timer.fire_at };
}

const decisionsOf = async (instanceId: string): Promise<string[]> =>
  (
    await postgres.adminPool.query<{ outcome: string }>(
      'select outcome from workflow_decision where instance_id = $1',
      [instanceId],
    )
  ).rows.map((row) => row.outcome);

describe('deemed outcomes after a restore of the database', () => {
  it('withholds what fell due before the instant the operator set, and says why', async () => {
    const { instanceId, timerId, fireAt } = await deemedDue(HOUR);
    const logger = recordingLogger();

    await expect(
      jobRun(logger, { deemedWithheldBefore: new Date(fireAt.getTime() + 1) })(context()),
    ).resolves.toMatchObject({ deemedWithheld: 1, fired: 0 });

    await expect(decisionsOf(instanceId)).resolves.toEqual([]);
    const alert = logger.lines.filter((line) => line.includes('workflow.deemed_withheld'));
    expect(alert).toHaveLength(1);
    expect(alert[0]).toContain(timerId);
    expect(alert[0]).toContain('restored');
  });

  it('grants what falls due at that instant', async () => {
    const { instanceId, fireAt } = await deemedDue(HOUR);

    await expect(
      jobRun(recordingLogger(), { deemedWithheldBefore: fireAt })(context()),
    ).resolves.toMatchObject({ fired: 1, deemedWithheld: 0 });
    await expect(decisionsOf(instanceId)).resolves.toEqual(['deemed_accepted']);
  });

  it('takes the instant from the environment of the worker', async () => {
    const { instanceId, timerId } = await deemedDue(HOUR);

    await startWorker({ WORKFLOW_DEEMED_WITHHOLD_BEFORE: new Date().toISOString() });
    await waitFor('the timer to be dealt with', async () =>
      (await statusOf(timerId)) === 'pending' ? undefined : true,
    );

    await expect(statusOf(timerId)).resolves.toBe('cancelled');
    await expect(decisionsOf(instanceId)).resolves.toEqual([]);
  });
});

describe('the time a timer is judged by', () => {
  const workerClockOff = (offsetMs: number): void => {
    vi.spyOn(systemClock, 'now').mockImplementation(() => new Date(Date.now() + offsetMs));
  };

  it('is the database time when the worker clock is an hour behind', async () => {
    const { timerId } = await deemedDue(HOUR / 2);
    workerClockOff(-HOUR);

    await expect(jobRun()(context())).resolves.toMatchObject({ fired: 1, notDue: 0 });
    await expect(statusOf(timerId)).resolves.toBe('fired');
  });

  it('is the database time when the worker clock is an hour ahead', async () => {
    const { instanceId } = await deemedDue(23.5 * HOUR);
    workerClockOff(HOUR);

    await expect(jobRun()(context())).resolves.toMatchObject({ fired: 1, deemedWithheld: 0 });
    await expect(decisionsOf(instanceId)).resolves.toEqual(['deemed_accepted']);
  });

  it('counts a timer the engine found not yet due', async () => {
    const run = timerSweepRun({
      sweep: () => Promise.resolve([{ timerId: randomUUID(), outcome: 'not_due' as const }]),
    });

    await expect(run(context())).resolves.toMatchObject({ examined: 1, notDue: 1 });
  });
});

async function attemptsOf(timerId: string): Promise<number> {
  const result = await postgres.adminPool.query<{ attempts: number }>(
    'select attempts from workflow_timer_attempt where timer_id = $1',
    [timerId],
  );
  return only(result.rows).attempts;
}

const passTheWait = (timerId: string) =>
  postgres.adminPool.query(
    `update workflow_timer_attempt set next_attempt_at = now() - interval '1 second'
      where timer_id = $1 and next_attempt_at > now() + interval '10 minutes'`,
    [timerId],
  );

async function overdueNcr() {
  harness.clock.at = new Date(Date.now() - 20 * DAY);
  const snapshot = await inScope(harness, actor.author, (tx) =>
    harness.engine.submit(tx, {
      actor: actor.author,
      record: { type: 'ncr', id: randomUUID() },
      templateKey: SLA_TEMPLATE,
      factsPublic: {},
    }),
  );
  return only(
    (
      await postgres.adminPool.query<{ id: string }>(
        'select id from workflow_timer where instance_id = $1',
        [snapshot.state.id],
      )
    ).rows,
  ).id;
}

describe('the timers of a switched-off module', () => {
  it('are not listed, never count, and fire once the module is on again', async () => {
    const { timerId } = await overdue();
    const logger = recordingLogger();
    const off = jobRun(logger, { registry: registryWithOff('submittal') });

    for (let run = 1; run <= 8; run += 1) {
      await expect(off(context())).resolves.toMatchObject({ examined: 0, failed: 0 });
    }
    await expect(attemptsOf(timerId)).resolves.toBe(0);

    await expect(jobRun(logger, { registry: registryWithOff() })(context())).resolves.toMatchObject(
      { fired: 1 },
    );
    await expect(statusOf(timerId)).resolves.toBe('fired');
  });

  it('do not hold up the others, however many wait ahead of them', async () => {
    const { timerId } = await overdue();
    await postgres.adminPool.query(
      `insert into workflow_timer
         (tenant_id, project_id, instance_id, step_id, kind, level, fire_at, party_org_id,
          participant_id)
       select tenant_id, project_id, instance_id, step_id, kind, level + extra, fire_at,
              party_org_id, participant_id
         from workflow_timer, generate_series(1, 149) as extra
        where id = $1`,
      [timerId],
    );
    const other = await overdueNcr();

    await expect(
      jobRun(recordingLogger(), { registry: registryWithOff('submittal') })(context()),
    ).resolves.toMatchObject({ examined: 1, fired: 1 });
    await expect(statusOf(other)).resolves.toBe('fired');
  });

  it('step back without a try when one reaches the engine', async () => {
    const { timerId } = await overdue();
    // Its own module is on, and a hook of the record needs one that is off.
    harness.module.beforeLock = () =>
      Promise.reject(
        new WorkflowHookError(
          {
            hook: 'onStepDecided',
            recordType: 'submittal',
            recordId: randomUUID(),
            instanceId: randomUUID(),
            stepId: null,
          },
          new ModuleDisabledError(),
        ),
      );
    const logger = recordingLogger();
    const run = jobRun(logger);

    for (let attempt = 1; attempt <= 9; attempt += 1) {
      await expect(run(context())).resolves.toMatchObject({ moduleOff: 1, failed: 0 });
      // It leaves the head of the queue, so that the next batch holds others.
      await expect(run(context())).resolves.toMatchObject({ examined: 0 });
      await passTheWait(timerId);
    }
    await expect(attemptsOf(timerId)).resolves.toBe(0);
    expect(logger.lines.join('\n')).not.toContain('workflow.timer_parked');
    expect(logger.lines.join('\n')).toContain('MODULE_DISABLED');

    harness.module.beforeLock = null;
    await expect(run(context())).resolves.toMatchObject({ fired: 1 });
  });
});

describe('the age of the oldest due timer', () => {
  const GAUGE = 'pm.workflow.timers.oldest_due_seconds';
  const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
  const reader = new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 3_600_000 });
  const provider = new MeterProvider({ readers: [reader] });

  beforeAll(() => {
    metrics.setGlobalMeterProvider(provider);
  });
  afterAll(async () => {
    metrics.disable();
    await provider.shutdown();
  });

  async function exported(): Promise<number | undefined> {
    exporter.reset();
    await provider.forceFlush();
    const found = exporter
      .getMetrics()
      .flatMap((resource) => resource.scopeMetrics)
      .flatMap((scope) => scope.metrics)
      .find((metric) => metric.descriptor.name === GAUGE);
    return found?.dataPoints.at(-1)?.value as number | undefined;
  }

  it('is read outside the job, so it grows while the job stands still', async () => {
    // No job at all: nothing will fire this timer.
    const worker = await startWorkerProcess(
      loadWorkerConfig(environment({ MODULES_DISABLED: '' }), { withRelay: false }),
      [],
      { jobDefinitions: [], buildWorkflowRegistry: () => registryWithOff() },
    );
    running.add(worker);
    await expect(exported()).resolves.toBe(0);

    const { timerId } = await overdue();
    const due = await postgres.adminPool.query<{ seconds: number }>(
      `select extract(epoch from now() - fire_at)::float8 as seconds
         from workflow_timer where id = $1`,
      [timerId],
    );
    const first = (await exported()) ?? 0;
    expect(first).toBeGreaterThanOrEqual(only(due.rows).seconds);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await expect(exported()).resolves.toBeGreaterThan(first);
  });

  it('leaves out the timers of a switched-off module', async () => {
    await overdue();
    const worker = await startWorkerProcess(
      loadWorkerConfig(environment(), { withRelay: false }),
      [],
      { jobDefinitions: [], buildWorkflowRegistry: () => registryWithOff('submittal') },
    );
    running.add(worker);

    await expect(exported()).resolves.toBe(0);
  });
});

describe('what the timer login sees of a record type', () => {
  it('reads it, and neither login can change it', async () => {
    const { timerId } = await overdue();

    const read = await timerPool.query('select record_type from workflow_timer where id = $1', [
      timerId,
    ]);
    expect(read.rows).toEqual([{ record_type: 'submittal' }]);
    const change = `update workflow_timer set record_type = 'ncr' where id = '${timerId}'`;
    await expect(timerPool.query(change)).rejects.toMatchObject({ code: '42501' });
    await expect(
      harness.database.withScope(scopeFor(actor.author), (tx) => tx.execute(sql.raw(change))),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});
