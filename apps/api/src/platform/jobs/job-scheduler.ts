/**
 * The one scheduler of the worker process (RULINGS §15), on BullMQ job schedulers in Valkey: no
 * new dependency, and no session state in PostgreSQL (a session advisory lock does not survive a
 * transaction pooler, and a transaction lock would stay open across a job's network calls).
 *
 * Each job has its own queue (`jobs.<name>`) with a global concurrency of one, so however many
 * workers run, a job starts once per interval, never beside itself, and a slow one holds up only
 * itself. Every worker rewrites the schedules now and then, because Valkey losing its data would
 * otherwise stop them for good.
 */
import { metrics } from '@opentelemetry/api';
import { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { driverFacts, errorClassName } from '../events/consumers/error-sanitiser.js';
import type { EventLogger } from '../events/observability/ports.js';
import { createHistogram, type TypedHistogram } from '../telemetry/metrics/instruments.js';
import type { JobOutcome } from '../telemetry/metrics/label-sets.js';
import type { JobContext, JobRun, JobSummary } from './define-job.js';

export interface ScheduledJob {
  readonly name: string;
  readonly everyMs: number;
  readonly timeLimitMs: number;
  readonly run: JobRun;
}

/** A job is asked to stop by itself when this share of its time limit has passed. */
const SOFT_LIMIT_SHARE = 0.8;
const DEFAULT_RECONCILE_MS = 60_000;
/** A Valkey that accepts and never answers must not stop later attempts. */
const RECONCILE_TIMEOUT_MS = 10_000;

export const jobQueueName = (job: string): string => `jobs.${job}`;
export const jobCursorKey = (job: string): string => `jobs:cursor:${job}`;

export interface JobSchedulerDependencies {
  readonly jobs: readonly ScheduledJob[];
  /** For the BullMQ workers, which block on Valkey: unlimited retries per request. */
  readonly workerConnection: Redis;
  /** For schedules and cursors: fails fast through an outage. */
  readonly commandConnection: Redis;
  readonly logger: EventLogger;
  readonly duration?: TypedHistogram<'pm.jobs.run.duration'>;
  /** How often the schedules are written again. */
  readonly reconcileMs?: number;
  /** How long one write of a schedule may take. */
  readonly reconcileTimeoutMs?: number;
}

export class JobScheduler {
  private readonly queues = new Map<string, Queue>();
  private readonly workers: Worker[] = [];
  private readonly stopping = new AbortController();
  /** Jobs whose run is still going here, including one abandoned at its time limit. */
  private readonly running = new Set<string>();
  private readonly duration: TypedHistogram<'pm.jobs.run.duration'>;
  private reconciling: Promise<void> | undefined;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly deps: JobSchedulerDependencies) {
    this.duration =
      deps.duration ?? createHistogram(metrics.getMeter('pm.jobs'), 'pm.jobs.run.duration');
  }

  /** Returns at once: with Valkey down the schedules are written by a later attempt. */
  start(): void {
    for (const job of this.deps.jobs) {
      const name = jobQueueName(job.name);
      const queue = new Queue(name, { connection: this.deps.commandConnection });
      const worker = new Worker(name, () => this.execute(job), {
        connection: this.deps.workerConnection,
        concurrency: 1,
      });
      // Without a listener BullMQ prints the raw error, whose message can carry the URL.
      const report = (error: Error): void => {
        this.deps.logger.warn(
          { code: 'VALKEY_QUEUE_ERROR', job: job.name, cause: error.name },
          'job queue error',
        );
      };
      queue.on('error', report);
      worker.on('error', report);
      this.queues.set(job.name, queue);
      this.workers.push(worker);
    }
    const reconcile = (): void => {
      this.reconciling ??= this.reconcile().finally(() => {
        this.reconciling = undefined;
      });
    };
    reconcile();
    this.timer = setInterval(reconcile, this.deps.reconcileMs ?? DEFAULT_RECONCILE_MS);
  }

  /** Takes no new run, asks running ones to stop after their current step, and waits for them. */
  async close(): Promise<void> {
    clearInterval(this.timer);
    this.stopping.abort();
    await Promise.all(this.workers.map((worker) => worker.close()));
    await this.reconciling;
    await Promise.all([...this.queues.values()].map((queue) => queue.close()));
  }

  /** Writing a schedule that exists neither adds a run nor moves the next one. */
  private async reconcile(): Promise<void> {
    for (const job of this.deps.jobs) {
      const queue = this.queues.get(job.name);
      if (queue === undefined) {
        continue;
      }
      try {
        await within(
          this.deps.reconcileTimeoutMs ?? RECONCILE_TIMEOUT_MS,
          (async () => {
            await queue.setGlobalConcurrency(1);
            await queue.upsertJobScheduler(
              job.name,
              { every: job.everyMs },
              { name: job.name, opts: { removeOnComplete: true, removeOnFail: true, attempts: 1 } },
            );
          })(),
        );
      } catch (error) {
        this.deps.logger.warn(
          { job: job.name, code: 'JOB_SCHEDULE_FAILED', cause: errorClassName(error) },
          'job schedule could not be written; it is tried again',
        );
      }
    }
  }

  /** One run. Never throws: a failed job is logged and counted, and waits for its next interval. */
  private async execute(job: ScheduledJob): Promise<void> {
    const startedAt = performance.now();
    let outcome: JobOutcome = 'succeeded';
    let summary: JobSummary = {};
    let failure: Record<string, unknown> = {};
    if (this.running.has(job.name)) {
      outcome = 'skipped';
    } else {
      try {
        const result = await this.runWithLimit(job);
        if (result === undefined) {
          outcome = 'timed_out';
        } else {
          summary = result;
        }
      } catch (error) {
        outcome = 'failed';
        failure = { cause: errorClassName(error), ...driverFacts(error) };
      }
    }
    const elapsedMs = performance.now() - startedAt;
    this.duration.record(elapsedMs / 1_000, { 'pm.job': job.name, 'pm.job.outcome': outcome });
    const fields = {
      ...summary,
      ...failure,
      job: job.name,
      outcome,
      durationMs: Math.round(elapsedMs),
    };
    if (outcome === 'succeeded') {
      this.deps.logger.info(fields, 'job run finished');
    } else {
      this.deps.logger.error(fields, 'job run finished');
    }
  }

  /** `undefined` when the time limit passed first. The run is told to stop, and left to end. */
  private async runWithLimit(job: ScheduledJob): Promise<JobSummary | undefined> {
    const limit = new AbortController();
    const context: JobContext = {
      signal: AbortSignal.any([
        this.stopping.signal,
        limit.signal,
        AbortSignal.timeout(Math.floor(job.timeLimitMs * SOFT_LIMIT_SHARE)),
      ]),
      state: this.stateOf(job.name),
    };
    this.running.add(job.name);
    const work = (async () => job.run(context))().finally(() => {
      this.running.delete(job.name);
    });
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => {
        limit.abort();
        resolve(undefined);
      }, job.timeLimitMs);
    });
    try {
      // `race` also observes a rejection that arrives after the limit, so none goes unhandled.
      return await Promise.race([work, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  private stateOf(job: string): JobContext['state'] {
    const key = jobCursorKey(job);
    const redis = this.deps.commandConnection;
    return {
      read: async () => (await redis.get(key)) ?? undefined,
      write: async (value) => {
        await (value === undefined ? redis.del(key) : redis.set(key, value));
      },
    };
  }
}

async function within(ms: number, work: Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Valkey did not answer within ${String(ms)} ms`));
    }, ms);
  });
  try {
    await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}
