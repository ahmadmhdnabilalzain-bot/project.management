/** What the tests of the workflow timer job share: the worker, the job and the records they time. */
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { createModuleSwitches } from '@pm/contracts';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, vi } from 'vitest';
import { loadWorkerConfig } from '../../src/config/process-config.js';
import type { BuildWorkflowRegistry } from '../../src/modules/workflow-registrations.js';
import { workflowTimerSweepJob } from '../../src/modules/platform/workflow/timer-sweep.job.js';
import { WorkflowRegistry } from '../../src/modules/platform/workflow/workflow-registry.js';
import { createPool } from '../../src/platform/database/create-pool.js';
import type { JobContext, JobRun } from '../../src/platform/jobs/define-job.js';
import { startWorkerProcess, type RunningWorker } from '../../src/processes/worker-process.js';
import { recordingLogger, waitFor } from '../events/support.js';
import { startValkey, type ValkeyFixture } from './infrastructure.js';
import { createHarness, type Harness, seedWorld } from './workflow-harness.js';
import { startWorkflowPostgres, type WorkflowPostgres } from './workflow-postgres.js';
import {
  instanceWithTimer,
  publishDeemedTemplate,
  publishSlaTemplate,
  TIMER_TABLES,
} from './workflow-timers.js';

export const DAY = 86_400_000;
export const HOUR = 3_600_000;
export const RECORD_DETAIL = 'quantities of tower one'; // must never be logged

export let postgres: WorkflowPostgres;
export let valkey: ValkeyFixture;
export let harness: Harness;
export let timerPool: pg.Pool;
/** Records whose lock always fails, so every timer of theirs fails. */
export const broken = new Set<string>();
export const running = new Set<RunningWorker>();
export function urlFor(role: string): string {
  const url = new URL(postgres.adminPool.options.connectionString ?? '');
  url.username = role;
  url.password = `${role}_dev`;
  return url.href;
}

/** The harness's record module, registered the way a product module registers its own. */
export const buildRegistry: BuildWorkflowRegistry = () => {
  const registry = new WorkflowRegistry(['submittal'], () => true);
  registry.register({
    recordType: 'submittal',
    module: harness.module,
    resolver: { resolve: () => Promise.resolve([]) },
    templateKeys: [],
  });
  registry.assertComplete();
  return registry;
};

/** One database, Valkey and harness per test file, and a clean timer table per test. */
export function useTimerJobFixture(): void {
  beforeAll(async () => {
    [postgres, valkey] = await Promise.all([startWorkflowPostgres(), startValkey()]);
    await seedWorld(postgres);
    harness = createHarness(postgres);
    harness.clock.at = new Date(Date.now() - 30 * DAY);
    await publishSlaTemplate(harness);
    await publishDeemedTemplate(harness);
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
    vi.restoreAllMocks();
    await postgres.adminPool.query(`delete from ${TIMER_TABLES.wsh}`);
  });
}

const spki = { publicKeyEncoding: { type: 'spki', format: 'der' } } as const;
const { publicKey } = generateKeyPairSync('ed25519', spki);

export const environment = (overrides: Record<string, string> = {}): Record<string, string> => ({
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

export async function startWorker(overrides: Record<string, string> = {}): Promise<RunningWorker> {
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

/** `submittal` and `ncr` run on the engine here, so one can be off beside the other. */
export function registryWithOff(...off: string[]): WorkflowRegistry {
  const registry = new WorkflowRegistry(['submittal', 'ncr'], (type) => !off.includes(type));
  for (const recordType of ['submittal', 'ncr'].filter((type) => !off.includes(type))) {
    registry.register({
      recordType,
      module: harness.module,
      resolver: { resolve: () => Promise.resolve([]) },
      templateKeys: [],
    });
  }
  registry.assertComplete();
  return registry;
}

/** The shipped job without the scheduler, so a test decides when it runs and reads its log. */
export function jobRun(
  logger = recordingLogger(),
  {
    registry,
    deemedWithheldBefore,
  }: { registry?: WorkflowRegistry; deemedWithheldBefore?: Date } = {},
): JobRun {
  const plan = workflowTimerSweepJob.create({
    database: harness.database,
    storage: null,
    orphanSweep: 'off',
    timers: {
      pool: timerPool,
      registry:
        registry ??
        buildRegistry(
          createModuleSwitches({ name: 'test', disabledModules: () => [] }),
          harness.database,
          logger,
        ),
      ...(deemedWithheldBefore && { deemedWithheldBefore }),
    },
    logger,
  });
  if (!('run' in plan)) {
    throw new Error(plan.unavailable);
  }
  return plan.run;
}

export const context = (): JobContext => ({
  signal: new AbortController().signal,
  state: { read: () => Promise.resolve(undefined), write: () => Promise.resolve() },
});

export async function overdue(recordId: string = randomUUID()) {
  harness.clock.at = new Date(Date.now() - 30 * DAY);
  return instanceWithTimer(postgres, harness, 'wsh', recordId);
}

export async function statusOf(timerId: string): Promise<string | undefined> {
  const result = await postgres.adminPool.query<{ status: string }>(
    `select status from ${TIMER_TABLES.wsh} where id = $1`,
    [timerId],
  );
  return result.rows[0]?.status;
}
export const allFired = (timerIds: readonly string[]) =>
  waitFor('the timers to fire', async () =>
    (await Promise.all(timerIds.map(statusOf))).every((status) => status === 'fired')
      ? true
      : undefined,
  );

/** What firing left behind, per instance: exactly one of each means it fired once. */
export async function effectsOf(
  instanceId: string,
): Promise<{ audited: number; announced: number }> {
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
