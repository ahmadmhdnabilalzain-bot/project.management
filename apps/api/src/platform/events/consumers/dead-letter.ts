import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { EventErrorCode } from '../errors.js';
import type { EventLogger } from '../observability/ports.js';
import { queueNameFor } from '../subscriptions.js';
import type { ConsumerRegistry } from './define-consumer.js';
import { reasonCodeOf } from './retry-policy.js';

/** The part of a failed BullMQ job the dead-letter queue reads and acts on. */
export interface FailedJob {
  readonly id?: string | undefined;
  readonly name: string;
  readonly data: unknown;
  readonly attemptsMade: number;
  readonly failedReason?: string | undefined;
  readonly finishedOn?: number | undefined;
  /** Moves the job back to waiting. `resetAttemptsMade` gives it a fresh set of attempts. */
  retry(state: 'failed', options: { resetAttemptsMade: boolean }): Promise<void>;
  remove(): Promise<void>;
}

/** The part of a BullMQ queue the dead-letter queue uses. */
export interface FailedJobSource {
  getFailed(start: number, end: number): Promise<FailedJob[]>;
  getJob(jobId: string): Promise<FailedJob | undefined>;
  close(): Promise<void>;
}

export type FailedJobSourceFactory = (queueName: string) => FailedJobSource;

export function bullmqFailedJobSource(connection: Redis): FailedJobSourceFactory {
  return (queueName) => new Queue(queueName, { connection });
}

/** One dead-lettered event, described by ids and codes only. Never the payload (ADR-0013 D5). */
export interface DeadLetterEntry {
  readonly eventId: string;
  readonly eventType: string;
  /** From the job data, which is not verified here. The worker verifies it on every attempt. */
  readonly tenantId: string | undefined;
  readonly attempts: number;
  readonly reasonCode: EventErrorCode;
  readonly failedAt: Date | undefined;
}

export interface DeadLetterOptions {
  /** Most entries one call returns or moves. Defaults to 50 (ADR-0013 D5 `dlq list --limit 50`). */
  readonly limit?: number;
}

export interface RequeueResult {
  readonly requeued: readonly string[];
}

const DEFAULT_LIMIT = 50;
/** Failed jobs read per call. BullMQ keeps at most 10,000 (the queue's `removeOnFail` count). */
const SCAN_WINDOW = 10_000;

/**
 * The operator's view of the failed set of each consumer queue, which ADR-0013 D5
 * makes the dead-letter queue: no copy, so no second write that could fail.
 *
 * Nothing here returns or logs a payload. A requeue only moves the job back to
 * waiting: the worker verifies the envelope again on delivery (signature, consumer,
 * age) and the inbox drops a repeat, so requeueing is safe to repeat. Every action
 * writes one structured log line.
 */
export class DeadLetterQueue {
  private readonly sources = new Map<string, FailedJobSource>();

  constructor(
    private readonly registry: ConsumerRegistry,
    private readonly sourceFor: FailedJobSourceFactory,
    private readonly logger: EventLogger,
  ) {}

  /** The failed events of one consumer, oldest failure first. */
  async list(consumer: string, options: DeadLetterOptions = {}): Promise<DeadLetterEntry[]> {
    const jobs = await this.failedJobs(consumer);
    const limit = options.limit ?? DEFAULT_LIMIT;
    const entries = jobs.slice(0, limit).map(toEntry);
    this.logger.info(
      { service: 'events-operator', consumer, action: 'dlq.list', count: entries.length },
      'dead-letter list',
    );
    return entries;
  }

  /**
   * Moves failed jobs back to waiting with their attempts reset: one event when
   * `eventId` is given, otherwise the oldest `limit` ones. Oldest first, so the
   * order of failure is kept.
   */
  async requeue(
    consumer: string,
    selection: { readonly eventId: string } | { readonly all: true },
    options: DeadLetterOptions = {},
  ): Promise<RequeueResult> {
    const jobs = await this.failedJobs(consumer);
    const chosen =
      'eventId' in selection
        ? jobs.filter((job) => job.id === selection.eventId)
        : jobs.slice(0, options.limit ?? DEFAULT_LIMIT);
    if ('eventId' in selection && chosen.length === 0) {
      throw new Error(
        `No failed event ${selection.eventId} in the queue of consumer "${consumer}".`,
      );
    }
    const requeued: string[] = [];
    for (const job of chosen) {
      // Read the reason first: a retry clears the job's failed reason.
      const code = reasonCodeOf(new Error(job.failedReason));
      await job.retry('failed', { resetAttemptsMade: true });
      requeued.push(job.id ?? 'unknown');
      this.logger.info(
        {
          service: 'events-operator',
          consumer,
          action: 'dlq.requeue',
          eventId: job.id,
          code,
        },
        'dead-letter requeue',
      );
    }
    return { requeued };
  }

  /** Removes one failed event after a human decision. The reason is logged with the action. */
  async discard(consumer: string, eventId: string, reason: string): Promise<void> {
    if (reason.trim() === '') {
      throw new Error('A discard needs a reason.');
    }
    const job = (await this.failedJobs(consumer)).find((candidate) => candidate.id === eventId);
    if (job === undefined) {
      throw new Error(`No failed event ${eventId} in the queue of consumer "${consumer}".`);
    }
    await job.remove();
    this.logger.warn(
      {
        service: 'events-operator',
        consumer,
        action: 'dlq.discard',
        eventId,
        code: reasonCodeOf(new Error(job.failedReason)),
        reason,
      },
      'dead-letter discard',
    );
  }

  async close(): Promise<void> {
    await Promise.all([...this.sources.values()].map((source) => source.close()));
    this.sources.clear();
  }

  private async failedJobs(consumer: string): Promise<FailedJob[]> {
    if (this.registry.find(consumer) === undefined) {
      throw new Error(`Unknown consumer "${consumer}".`);
    }
    const jobs = await this.source(consumer).getFailed(0, SCAN_WINDOW - 1);
    return [...jobs].sort((left, right) => (left.finishedOn ?? 0) - (right.finishedOn ?? 0));
  }

  private source(consumer: string): FailedJobSource {
    const name = queueNameFor(consumer);
    let source = this.sources.get(name);
    if (source === undefined) {
      source = this.sourceFor(name);
      this.sources.set(name, source);
    }
    return source;
  }
}

function toEntry(job: FailedJob): DeadLetterEntry {
  const data = typeof job.data === 'object' && job.data !== null ? job.data : {};
  const tenantId =
    'tenantId' in data && typeof data.tenantId === 'string' ? data.tenantId : undefined;
  return {
    eventId: job.id ?? 'unknown',
    eventType: job.name,
    tenantId,
    attempts: job.attemptsMade,
    reasonCode: reasonCodeOf(new Error(job.failedReason)),
    failedAt: job.finishedOn === undefined ? undefined : new Date(job.finishedOn),
  };
}
