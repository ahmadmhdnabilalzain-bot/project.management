import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { EVENT_ERROR_CODES, type EventErrorCode } from '../errors.js';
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
  /** How many jobs the failed set holds. */
  failedCount(): Promise<number>;
  /** One page of the failed set, oldest failure first. `start` and `end` are inclusive positions. */
  failedOldestFirst(start: number, end: number): Promise<FailedJob[]>;
  close(): Promise<void>;
}

export type FailedJobSourceFactory = (queueName: string) => FailedJobSource;

export function bullmqFailedJobSource(connection: Redis): FailedJobSourceFactory {
  return (queueName) => {
    const queue = new Queue(queueName, { connection });
    return {
      failedCount: () => queue.getFailedCount(),
      // `getFailed` reads newest first; the failed set is a sorted set, so ascending pages are stable.
      failedOldestFirst: (start, end) => queue.getJobs(['failed'], start, end, true),
      close: () => queue.close(),
    };
  };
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

export interface RequeueOptions extends DeadLetterOptions {
  /**
   * Requeue `INVALID_ENVELOPE_SIGNATURE` jobs too. They are a security signal (a forged
   * or altered envelope, or a retired key), so a requeue refuses them unless the operator says so.
   */
  readonly force?: boolean;
  /** Moves nothing: the result names what a requeue would move. */
  readonly dryRun?: boolean;
}

export interface RequeueResult {
  /** The ids moved back to waiting, oldest failure first. */
  readonly requeued: readonly string[];
  /** The ids left in the failed set because they are `INVALID_ENVELOPE_SIGNATURE` and `force` was not set. */
  readonly skipped: readonly string[];
}

/** A bulk requeue that failed partway. `requeued` is what had already moved, so the operator knows. */
export class PartialRequeueError extends Error {
  constructor(
    readonly consumer: string,
    readonly requeued: readonly string[],
    options: { readonly cause: unknown },
  ) {
    super(
      `Requeue for consumer "${consumer}" failed after moving ${String(requeued.length)} event(s): ${requeued.join(', ')}`,
      options,
    );
    this.name = 'PartialRequeueError';
  }
}

const DEFAULT_LIMIT = 50;
/** Failed jobs read per round trip, so one call never loads the whole failed set (BullMQ keeps up to 10,000). */
const PAGE_SIZE = 100;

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
    const jobs = await this.collect(consumer, () => true, options.limit ?? DEFAULT_LIMIT);
    const entries = jobs.map(toEntry);
    this.logger.info(
      { service: 'events-operator', consumer, action: 'dlq.list', count: entries.length },
      'dead-letter list',
    );
    return entries;
  }

  /** How many events of one consumer are dead-lettered. */
  async count(consumer: string): Promise<number> {
    this.assertKnown(consumer);
    return this.source(consumer).failedCount();
  }

  /**
   * Moves failed jobs back to waiting with their attempts reset: one event when
   * `eventId` is given, otherwise the oldest `limit` ones, read a page at a time.
   * Oldest first, so the order of failure is kept.
   *
   * `INVALID_ENVELOPE_SIGNATURE` jobs are refused unless `force` is set: a bulk
   * requeue leaves them in place and lists them in `skipped`, a requeue of one named
   * event throws. If a retry fails partway, the thrown `PartialRequeueError` carries
   * the ids already moved.
   */
  async requeue(
    consumer: string,
    selection: { readonly eventId: string } | { readonly all: true },
    options: RequeueOptions = {},
  ): Promise<RequeueResult> {
    const force = options.force === true;
    const skipped: string[] = [];
    const isSignatureFailure = (job: FailedJob): boolean =>
      reasonCodeOf(new Error(job.failedReason)) === EVENT_ERROR_CODES.invalidEnvelopeSignature;
    let chosen: FailedJob[];
    if ('eventId' in selection) {
      chosen = await this.collect(consumer, (job) => job.id === selection.eventId, 1);
      const [only] = chosen;
      if (only === undefined) {
        throw new Error(
          `No failed event ${selection.eventId} in the queue of consumer "${consumer}".`,
        );
      }
      if (!force && isSignatureFailure(only)) {
        throw new Error(
          `Event ${selection.eventId} failed with ${EVENT_ERROR_CODES.invalidEnvelopeSignature}, a security signal. ` +
            'Find out why before requeueing it; pass force: true to requeue it anyway.',
        );
      }
    } else {
      chosen = await this.collect(
        consumer,
        (job) => {
          if (!force && isSignatureFailure(job)) {
            skipped.push(job.id ?? 'unknown');
            return false;
          }
          return true;
        },
        options.limit ?? DEFAULT_LIMIT,
      );
    }
    const requeued: string[] = [];
    if (options.dryRun === true) {
      return { requeued: chosen.map((job) => job.id ?? 'unknown'), skipped };
    }
    for (const job of chosen) {
      // Read the reason first: a retry clears the job's failed reason.
      const code = reasonCodeOf(new Error(job.failedReason));
      try {
        await job.retry('failed', { resetAttemptsMade: true });
      } catch (error) {
        throw new PartialRequeueError(consumer, requeued, { cause: error });
      }
      requeued.push(job.id ?? 'unknown');
      this.logger.info(
        {
          service: 'events-operator',
          consumer,
          action: 'dlq.requeue',
          eventId: job.id,
          code,
          forced: force,
        },
        'dead-letter requeue',
      );
    }
    return { requeued, skipped };
  }

  /**
   * Removes one failed event after a human decision. The reason is written to the log
   * with the action, so it must hold no business data (no names, amounts or document contents).
   */
  async discard(
    consumer: string,
    eventId: string,
    reason: string,
    { dryRun = false }: { readonly dryRun?: boolean } = {},
  ): Promise<DeadLetterEntry> {
    if (reason.trim() === '') {
      throw new Error('A discard needs a reason.');
    }
    const [job] = await this.collect(consumer, (candidate) => candidate.id === eventId, 1);
    if (job === undefined) {
      throw new Error(`No failed event ${eventId} in the queue of consumer "${consumer}".`);
    }
    const entry = toEntry(job);
    if (dryRun) {
      return entry;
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
    return entry;
  }

  async close(): Promise<void> {
    await Promise.all([...this.sources.values()].map((source) => source.close()));
    this.sources.clear();
  }

  /**
   * Walks the failed set oldest first, one page at a time, and returns the first
   * `max` jobs that `accept`s. Stops reading as soon as it has them, so a small
   * request never loads the whole set.
   */
  private async collect(
    consumer: string,
    accept: (job: FailedJob) => boolean,
    max: number,
  ): Promise<FailedJob[]> {
    this.assertKnown(consumer);
    const source = this.source(consumer);
    const found: FailedJob[] = [];
    for (let start = 0; found.length < max; start += PAGE_SIZE) {
      const page = await source.failedOldestFirst(start, start + PAGE_SIZE - 1);
      found.push(...page.filter(accept).slice(0, max - found.length));
      // Stop only on an empty page. BullMQ drops ids whose job hash is gone, so a page can
      // come back short while more failed ids remain; positions still advance by PAGE_SIZE.
      if (page.length === 0) {
        break;
      }
    }
    return found;
  }

  private assertKnown(consumer: string): void {
    if (this.registry.find(consumer) === undefined) {
      throw new Error(`Unknown consumer "${consumer}".`);
    }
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
