import type { EventEnvelope } from '@pm/contracts';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { MAX_DELIVERY_ATTEMPTS } from '../consumers/retry-policy.js';
import type { EventLogger } from '../observability/ports.js';
import { queueNameFor } from '../subscriptions.js';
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

/** BullMQ publisher and Valkey inspector over one ioredis connection. */
export class BullmqEventTransport implements EventPublisher, ValkeyInspector {
  private readonly queues = new Map<string, Queue>();

  constructor(
    private readonly connection: Redis,
    private readonly logger: Pick<EventLogger, 'warn'>,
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

  async memoryReport(): Promise<ValkeyMemoryReport> {
    const info = await this.connection.info('memory');
    return toMemoryReport(parseInfo(info));
  }

  async waitingJobs(consumers: readonly string[]): Promise<Readonly<Record<string, number>>> {
    const counts = await Promise.all(
      consumers.map(
        async (consumer) => [consumer, await this.queue(consumer).getWaitingCount()] as const,
      ),
    );
    return Object.fromEntries(counts);
  }

  async close(): Promise<void> {
    await Promise.all([...this.queues.values()].map((queue) => queue.close()));
  }
}
