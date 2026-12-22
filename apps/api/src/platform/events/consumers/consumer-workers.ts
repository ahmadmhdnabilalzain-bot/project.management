import { DelayedError, Worker, type Job, type WorkerOptions } from 'bullmq';
import type { Redis } from 'ioredis';
import { EVENT_ERROR_CODES } from '../errors.js';
import type { EventLogger } from '../observability/ports.js';
import { queueNameFor } from '../subscriptions.js';
import { assertValkeyPolicy, type ValkeyInspector } from '../relay/valkey.js';
import type { ConsumerDefinition, ConsumerRegistry } from './define-consumer.js';
import { DeliveryDeferred } from './effect-failure.js';
import { errorClassName } from './error-sanitiser.js';
import {
  createBackoffStrategy,
  DEFAULT_RETRY_TIMING,
  isFinalFailure,
  reasonCodeOf,
  type RetryTiming,
} from './retry-policy.js';
import { runConsumerDelivery, type ConsumerRuntime } from './run-consumer.js';

/** The part of a BullMQ job a consumer worker reads. */
export interface QueueJob {
  readonly id?: string | undefined;
  readonly data: unknown;
  /** Failed attempts so far, so the current attempt is `attemptsMade + 1`. */
  readonly attemptsMade: number;
}

/** The part of a BullMQ worker this runner uses. */
export interface QueueWorker {
  on(event: 'error', listener: (error: Error) => void): unknown;
  /** Fires after every failed attempt, including one that will be retried. `job` can be missing. */
  on(event: 'failed', listener: (job: QueueJob | undefined, error: Error) => void): unknown;
  close(): Promise<void>;
}

export interface QueueWorkerOptions {
  readonly concurrency: number;
  /** Stalls after which BullMQ fails a job without running it. Its default (1) when absent. */
  readonly maxStalledCount?: number;
  readonly backoffStrategy: (attemptsMade: number, type?: string, error?: Error) => number;
}

/** Creates the queue worker of one consumer. Injected so unit tests need no Valkey. */
export type QueueWorkerFactory = (
  queueName: string,
  processor: (job: QueueJob) => Promise<void>,
  options: QueueWorkerOptions,
) => QueueWorker;

/** The production factory: a BullMQ worker over one shared connection (`maxRetriesPerRequest: null`). */
export function bullmqWorkerFactory(
  connection: Redis,
  /** How fast a dead worker's job is found. BullMQ's defaults unless a test sets them. */
  timing: Pick<WorkerOptions, 'lockDuration' | 'stalledInterval'> = {},
): QueueWorkerFactory {
  return (queueName, processor, options) =>
    new Worker(
      queueName,
      async (job: Job, token?: string) => {
        try {
          await processor(job);
        } catch (error) {
          if (!(error instanceof DeliveryDeferred)) {
            throw error;
          }
          // BullMQ counts no attempt for a `DelayedError`, and emits no `failed`.
          await job.moveToDelayed(Date.now() + error.delayMs, token);
          throw new DelayedError();
        }
      },
      {
        ...timing,
        connection,
        concurrency: options.concurrency,
        ...(options.maxStalledCount === undefined
          ? {}
          : { maxStalledCount: options.maxStalledCount }),
        settings: { backoffStrategy: options.backoffStrategy },
      },
    );
}

export interface ConsumerWorkersDependencies {
  readonly runtime: ConsumerRuntime;
  readonly workerFactory: QueueWorkerFactory;
  /** Read once at start-up: the worker refuses a Valkey that is not `noeviction` with a limit (ADR-0013 D12). */
  readonly inspector: Pick<ValkeyInspector, 'memoryReport'>;
  readonly logger: EventLogger;
  readonly random?: () => number;
  readonly retryTiming?: RetryTiming;
}

/** Stalls that expire no lease: a worker that died before its claim or after its record. */
const STALL_MARGIN = 5;

/**
 * An outside-effect job ends through its lease limit, which the processor applies. BullMQ counts
 * every stall of a job for its whole life and then fails it without calling the processor, so
 * its limit must lie above that one, or the job row stays `running` for good.
 */
function stallLimit(consumer: ConsumerDefinition): Pick<QueueWorkerOptions, 'maxStalledCount'> {
  return consumer.kind === 'outside-effect'
    ? { maxStalledCount: consumer.maxExpiredLeases + STALL_MARGIN }
    : {};
}

/**
 * Runs every consumer of a registry as a BullMQ worker on `events.<consumer>`
 * (ADR-0013 D4, D5, D11). Each worker verifies and delivers through
 * `runConsumerDelivery`, returns nothing (so BullMQ stores no return value) and
 * lets the wrapper's sanitised error, whose message is only the reason code, fail
 * the job. Retries use the jittered exponential backoff of `retry-policy.ts`, and a
 * non-retryable reason goes to the failed set at once: that set is the dead-letter
 * queue (`dead-letter.ts`).
 */
export class ConsumerWorkers {
  private readonly workers: { readonly consumer: string; readonly worker: QueueWorker }[] = [];
  private started = false;

  constructor(
    private readonly registry: ConsumerRegistry,
    private readonly dependencies: ConsumerWorkersDependencies,
  ) {}

  /**
   * Checks the Valkey policy, then starts one worker per consumer. Throws
   * `ValkeyPolicyError` before any worker exists when the policy is wrong.
   */
  async start(): Promise<void> {
    if (this.started) {
      throw new Error('The consumer workers are already started.');
    }
    this.started = true;
    try {
      assertValkeyPolicy(await this.dependencies.inspector.memoryReport());
    } catch (error) {
      this.started = false;
      throw error;
    }
    try {
      for (const consumer of this.registry.consumers) {
        this.workers.push({ consumer: consumer.name, worker: this.startOne(consumer) });
      }
    } catch (error) {
      // Do not leave half a worker set running when a later consumer fails to start. A
      // failure while cleaning up is logged and never replaces the error that caused it.
      await this.close().catch((closeError: unknown) => {
        this.dependencies.logger.error(
          { service: 'worker', cause: errorClassName(closeError) },
          'cleanup after failed start',
        );
      });
      throw error;
    }
    this.dependencies.logger.info(
      { service: 'worker', consumers: this.registry.consumers.length },
      'consumer workers started',
    );
  }

  /**
   * Stops taking jobs and waits for the active ones to finish (graceful shutdown).
   * Every worker is asked to close, whatever the others do. A worker whose close
   * fails stays tracked, so a second `close()` can retry it and no worker is left
   * running without a handle. Each failure is logged by error class only, then an
   * `AggregateError` carries them all. The set counts as stopped, and can be started
   * again, only once every worker has closed.
   */
  async close(): Promise<void> {
    const entries = this.workers.splice(0);
    const results = await Promise.allSettled(entries.map((entry) => entry.worker.close()));
    const failures: Error[] = [];
    results.forEach((result, index) => {
      const entry = entries[index];
      if (result.status === 'fulfilled' || entry === undefined) {
        return;
      }
      this.workers.push(entry);
      // Never the raw reason: its message can carry a connection string, and whoever catches
      // the aggregate may serialise `.errors`. Only the consumer and the error class travel on.
      failures.push(new Error(`${entry.consumer}: ${errorClassName(result.reason)}`));
      this.dependencies.logger.error(
        { service: 'worker', consumer: entry.consumer, cause: errorClassName(result.reason) },
        'worker close failed',
      );
    });
    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        `${String(failures.length)} of ${String(entries.length)} consumer workers failed to close`,
      );
    }
    this.started = false;
  }

  private startOne(consumer: ConsumerDefinition): QueueWorker {
    const { runtime, workerFactory, logger, random, retryTiming } = this.dependencies;
    const worker = workerFactory(
      queueNameFor(consumer.name),
      async (job) => {
        // The wrapper logs the failure and throws only the reason code. Whether the job
        // is dead-lettered is known only after BullMQ decides, in the `failed` hook below.
        await runConsumerDelivery(runtime, consumer, job.data, { attempt: job.attemptsMade + 1 });
      },
      {
        concurrency: consumer.concurrency,
        ...stallLimit(consumer),
        backoffStrategy: createBackoffStrategy(
          consumer.maxAttempts,
          random,
          retryTiming ?? DEFAULT_RETRY_TIMING,
        ),
      },
    );
    worker.on('failed', (job, error) => {
      const code = reasonCodeOf(error);
      const attempts = job?.attemptsMade ?? 0;
      // BullMQ fails a stalled job itself, whatever attempts are left. Otherwise the job
      // is dead-lettered only when this was its last attempt or the reason is not retryable.
      if (
        code === EVENT_ERROR_CODES.jobStalled ||
        isFinalFailure(code, attempts, consumer.maxAttempts)
      ) {
        // The alert signal of ADR-0013 D9: an `error` line when a job enters the failed set.
        logger.error(
          {
            service: 'worker',
            consumer: consumer.name,
            ...(job?.id === undefined ? {} : { eventId: job.id }),
            code,
            attempt: attempts,
          },
          'event dead-lettered',
        );
      }
    });
    worker.on('error', (error) => {
      logger.error(
        {
          service: 'worker',
          consumer: consumer.name,
          code: EVENT_ERROR_CODES.valkeyUnavailable,
          cause: errorClassName(error),
        },
        'queue worker error',
      );
    });
    return worker;
  }
}
