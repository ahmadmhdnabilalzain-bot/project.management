import type { EventEnvelope } from '@pm/contracts';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { MAX_DELIVERY_ATTEMPTS } from '../consumers/retry-policy.js';
import type { EventLogger } from '../observability/ports.js';
import { queueNameFor } from '../subscriptions.js';
import type { QueueStats, QueueStatsReader } from './queue-stats.js';
import type { ValkeyInspector, ValkeyMemoryReport } from './valkey.js';
import { parseInfo, toMemoryReport } from './valkey.js';

/** Where the relay puts a signed envelope: one job per subscribed consumer. */
export interface EventPublisher {
  /** Adds the job. A repeated `jobId` while the job is still known is ignored by BullMQ. */
  publish(consumer: string, envelope: EventEnvelope): Promise<void>;
}

/**
 * Job options of every consumer queue (ADR-0013 D5). `custom` backoff is
 * implemented by each consumer worker's `settings.backoffStrategy` (`consumers/retry-policy.ts`). The completed
 * window is what lets BullMQ drop a duplicate publish after a relay crash.
 */
export const EVENT_JOB_OPTIONS = {
  attempts: MAX_DELIVERY_ATTEMPTS,
  backoff: { type: 'custom' },
  removeOnComplete: { age: 3_600, count: 10_000 },
  removeOnFail: { age: 2_592_000, count: 10_000 },
} as const;

/** Bound on one read, so a Valkey that accepts and never answers cannot hang the relay. */
export const DEFAULT_READ_TIMEOUT_MS = 5_000;

/**
 * An ioredis command timeout is not enough: BullMQ waits for a ready connection before it sends
 * anything, and a silent server never gets that far.
 */
async function within<T>(ms: number, read: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Valkey did not answer within ${String(ms)} ms`));
    }, ms);
  });
  try {
    return await Promise.race([read, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** BullMQ publisher and Valkey inspector over one ioredis connection. */
export class BullmqEventTransport implements EventPublisher, ValkeyInspector, QueueStatsReader {
  private readonly queues = new Map<string, Queue>();

  constructor(
    private readonly connection: Redis,
    private readonly logger: Pick<EventLogger, 'warn'>,
    private readonly readTimeoutMs = DEFAULT_READ_TIMEOUT_MS,
  ) {}

  private queue(consumer: string): Queue {
    const name = queueNameFor(consumer);
    let queue = this.queues.get(name);
    if (queue === undefined) {
      queue = new Queue(name, { connection: this.connection });
      // Without a listener BullMQ prints the raw error. The message can carry the URL.
      queue.on('error', (error) => {
        this.logger.warn(
          { code: 'VALKEY_QUEUE_ERROR', queue: name, cause: error.name },
          'Valkey queue error',
        );
      });
      this.queues.set(name, queue);
    }
    return queue;
  }

  async publish(consumer: string, envelope: EventEnvelope): Promise<void> {
    await this.queue(consumer).add(envelope.eventType, envelope, {
      ...EVENT_JOB_OPTIONS,
      jobId: envelope.eventId,
    });
  }

  /** Where the consumer's queue holds this event's job, or `unknown` when it does not. */
  async jobState(consumer: string, eventId: string): Promise<string> {
    return within(this.readTimeoutMs, this.queue(consumer).getJobState(eventId));
  }

  async memoryReport(): Promise<ValkeyMemoryReport> {
    const info = await within(this.readTimeoutMs, this.connection.info('memory'));
    return toMemoryReport(parseInfo(info));
  }

  async waitingJobs(consumers: readonly string[]): Promise<Readonly<Record<string, number>>> {
    const counts = await within(
      this.readTimeoutMs,
      Promise.all(
        consumers.map(
          async (consumer) => [consumer, await this.queue(consumer).getWaitingCount()] as const,
        ),
      ),
    );
    return Object.fromEntries(counts);
  }

  async queueStats(consumers: readonly string[]): Promise<Readonly<Record<string, QueueStats>>> {
    const stats = await within(
      this.readTimeoutMs,
      Promise.all(
        consumers.map(async (consumer) => [consumer, await this.statsOf(consumer)] as const),
      ),
    );
    return Object.fromEntries(stats);
  }

  private async statsOf(consumer: string): Promise<QueueStats> {
    const queue = this.queue(consumer);
    const counts = await queue.getJobCounts('wait', 'active', 'delayed', 'failed');
    // `asc` reads a list from its oldest end.
    const [oldest] = await queue.getJobs(['wait'], 0, 0, true);
    return {
      wait: counts['wait'] ?? 0,
      active: counts['active'] ?? 0,
      delayed: counts['delayed'] ?? 0,
      failed: counts['failed'] ?? 0,
      oldestWaitingAtMs: oldest?.timestamp,
    };
  }

  async close(): Promise<void> {
    await Promise.all([...this.queues.values()].map((queue) => queue.close()));
  }
}
