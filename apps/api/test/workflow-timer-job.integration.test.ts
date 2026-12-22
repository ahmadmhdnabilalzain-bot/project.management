/**
 * The timer tick as the worker runs it: real PostgreSQL, the real `pm_timer` and `pm_app` logins,
 * a real Valkey under the scheduler. The record module is the test's own, registered as a real one
 * is, because no module on main has a record type on the engine yet.
 */
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { createModuleSwitches } from '@pm/contracts';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { loadWorkerConfig } from '../src/config/process-config.js';
import type { BuildWorkflowRegistry } from '../src/modules/workflow-registrations.js';
import {
  timerSweepRun,
  workflowTimerSweepJob,
} from '../src/modules/platform/workflow/timer-sweep.job.js';
import { WorkflowRegistry } from '../src/modules/platform/workflow/workflow-registry.js';
import { createPool } from '../src/platform/database/create-pool.js';
import type { JobRun } from '../src/platform/jobs/define-job.js';
import { startWorkerProcess, type RunningWorker } from '../src/processes/worker-process.js';
import { recordingLogger, waitFor } from './events/support.js';
import { startValkey, type ValkeyFixture } from './support/infrastructure.js';
import { createHarness, type Harness, seedWorld } from './support/workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './support/workflow-postgres.js';
import { instanceWithTimer, publishSlaTemplate, TIMER_TABLES } from './support/workflow-timers.js';

const DAY = 86_400_000;
const RECORD_DETAIL = 'quantities of tower one'; // must never be logged

let postgres: WorkflowPostgres;
let valkey: ValkeyFixture;
let harness: Harness;
let timerPool: pg.Pool;
/** Records whose lock always fails, so every timer of theirs fails. */
const broken = new Set<string>();
const running = new Set<RunningWorker>();
function urlFor(role: string): string {
  const url = new URL(postgres.adminPool.options.connectionString ?? '');
  url.username = role;
  url.password = `${role}_dev`;
  return url.href;
}

/** The harness's record module, registered the way a product module registers its own. */
const buildRegistry: BuildWorkflowRegistry = () => {
  const registry = new WorkflowRegistry(['submittal'], () => true);
  registry.register({
    recordType: 'submittal',
    module: harness.module,
    resolver: { resolve: () => Promise.resolve([]) },
  });
  registry.assertComplete();
  return registry;
};

beforeAll(async () => {
  [postgres, valkey] = await Promise.all([startWorkflowPostgres(), startValkey()]);
  await seedWorld(postgres);
  harness = createHarness(postgres);
  harness.clock.at = new Date(Date.now() - 30 * DAY);
  await publishSlaTemplate(harness);
  const lock = harness.module.lockRecord.bind(harness.module);
  harness.module.lockRecord = async (tx, record) => {
    if (broken.has(record.id)) {
      throw new TypeError(RECORD_DETAIL);
    }
    await lock(tx, record);
  };
  timerPool = createPool(
    {
      url: urlFor('pm_timer'),
      poolMax: 2,
      connectTimeoutMs: 5_000,
      statementTimeoutMs: 10_000,
    },
    (error) => {
      throw error;
    },
  );
});

afterAll(async () => {
  await timerPool.end();
  await valkey.stop();
  await postgres.stop();
});

afterEach(async () => {
  await Promise.all([...running].map((worker) => worker.stop()));
  running.clear();
  harness.module.beforeLock = null;
  await postgres.adminPool.query(`delete from ${TIMER_TABLES.wsh}`);
});

const spki = { publicKeyEncoding: { type: 'spki', format: 'der' } } as const;
const { publicKey } = generateKeyPairSync('ed25519', spki);

const environment = (overrides: Record<string, string> = {}): Record<string, string> => ({
  NODE_ENV: 'test',
  DEPLOYMENT_PROFILE: 'local',
  TELEMETRY_MODE: 'off',
  LOG_LEVEL: 'silent',
  HOST: '127.0.0.1',
  EVENTS_WORKER_HEALTH_PORT: '0',
  ATTACHMENT_ORPHAN_SWEEP: 'off',
  VALKEY_URL: valkey.url,
  DATABASE_URL: urlFor('pm_app'),
  WORKFLOW_TIMER_DATABASE_URL: urlFor('pm_timer'),
  EVENTS_VERIFY_PUBLIC_KEYS: `k1:${publicKey.toString('base64')}`,
  ...overrides,
});

async function startWorker(overrides: Record<string, string> = {}): Promise<RunningWorker> {
  const worker = await startWorkerProcess(
    loadWorkerConfig(environment(overrides), { withRelay: false }),
    [],
    {
      // The shipped job, only more often than once a minute.
      jobDefinitions: [{ ...workflowTimerSweepJob, everyMs: 200 }],
      buildWorkflowRegistry: buildRegistry,
    },
  );
  running.add(worker);
  return worker;
}

/** The shipped job without the scheduler, so a test decides when it runs and reads its log. */
function jobRun(logger = recordingLogger()): JobRun {
  const plan = workflowTimerSweepJob.create({
    database: harness.database,
    storage: null,
    orphanSweep: 'off',
    timers: {
      pool: timerPool,
      registry: buildRegistry(
        createModuleSwitches({ name: 'test', disabledModules: () => [] }),
        harness.database,
        logger,
      ),
    },
    logger,
  });
  if (!('run' in plan)) {
    throw new Error(plan.unavailable);
  }
  return plan.run;
}

const context = () => ({
  signal: new AbortController().signal,
  state: { read: () => Promise.resolve(undefined), write: () => Promise.resolve() },
});

async function overdue(recordId: string = randomUUID()) {
  harness.clock.at = new Date(Date.now() - 30 * DAY);
  return instanceWithTimer(postgres, harness, 'wsh', recordId);
}

async function statusOf(timerId: string): Promise<string | undefined> {
  const result = await postgres.adminPool.query<{ status: string }>(
    `select status from ${TIMER_TABLES.wsh} where id = $1`,
    [timerId],
  );
  return result.rows[0]?.status;
}
const allFired = (timerIds: readonly string[]) =>
  waitFor('the timers to fire', async () =>
    (await Promise.all(timerIds.map(statusOf))).every((status) => status === 'fired')
      ? true
      : undefined,
  );

/** What firing left behind, per instance: exactly one of each means it fired once. */
async function effectsOf(instanceId: string): Promise<{ audited: number; announced: number }> {
  const result = await postgres.adminPool.query<{ audited: number; announced: number }>(
    `select
       (select count(*)::int from audit_event
         where action = 'workflow.timer_fired' and record_id = $1::uuid) as audited,
       (select count(*)::int from outbox_event
         where event_type = 'workflow.sla_breached.v1'
           and payload->>'workflow_instance_id' = $1::text) as announced`,
    [instanceId],
  );
  return result.rows[0] ?? { audited: -1, announced: -1 };
}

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
