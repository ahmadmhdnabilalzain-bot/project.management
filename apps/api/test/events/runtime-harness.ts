import type { Queue } from 'bullmq';
import { systemClock } from '../../src/platform/events/clock.js';
import {
  bullmqWorkerFactory,
  ConsumerWorkers,
} from '../../src/platform/events/consumers/consumer-workers.js';
import {
  bullmqFailedJobSource,
  DeadLetterQueue,
} from '../../src/platform/events/consumers/dead-letter.js';
import {
  createConsumerRegistry,
  type ConsumerDefinition,
} from '../../src/platform/events/consumers/define-consumer.js';
import { InMemoryEventMetrics } from '../../src/platform/events/observability/ports.js';
import { BullmqEventTransport } from '../../src/platform/events/relay/publisher.js';
import { queueNameFor } from '../../src/platform/events/subscriptions.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { type EventsFixture, recordingLogger, startEventsFixture, waitFor } from './support.js';

/** Waits of 20 ms instead of 5 s, so a retry test finishes in a moment. */
const FAST_RETRY = { baseDelayMs: 20, jitter: 0 };

/**
 * Real PostgreSQL and Valkey plus the helpers the consumer-runtime integration tests
 * share: start workers, look at the failed set, count rows, dump the raw Valkey keys.
 */
export class RuntimeHarness {
  readonly keys = new InMemoryEventKeys();
  readonly logger = recordingLogger();
  readonly metrics = new InMemoryEventMetrics();
  readonly rawQueues: Queue[] = [];
  fixture!: EventsFixture;
  transport!: BullmqEventTransport;
  private readonly started: ConsumerWorkers[] = [];
  private readonly views: DeadLetterQueue[] = [];

  async start(): Promise<void> {
    this.keys.rotateTo('k1');
    this.fixture = await startEventsFixture();
    this.transport = new BullmqEventTransport(this.fixture.connection, { warn: () => undefined });
  }

  async stop(): Promise<void> {
    await Promise.all(this.started.map((workers) => workers.close()));
    await Promise.all(this.rawQueues.map((queue) => queue.close()));
    await Promise.all(this.views.map((view) => view.close()));
    await this.transport.close();
    await this.fixture.stop();
  }

  async startWorkers(...consumers: ConsumerDefinition[]): Promise<ConsumerWorkers> {
    const workers = new ConsumerWorkers(createConsumerRegistry(consumers), {
      runtime: {
        database: this.fixture.database,
        keys: this.keys.verifyOnly(),
        clock: systemClock,
        logger: this.logger,
        metrics: this.metrics,
      },
      workerFactory: bullmqWorkerFactory(this.fixture.connection),
      inspector: this.transport,
      logger: this.logger,
      retryTiming: FAST_RETRY,
    });
    await workers.start();
    this.started.push(workers);
    return workers;
  }

  /** The operator's view of the failed set of the given consumers. */
  dlqFor(...consumers: ConsumerDefinition[]): DeadLetterQueue {
    const view = new DeadLetterQueue(
      createConsumerRegistry(consumers),
      bullmqFailedJobSource(this.fixture.connection),
      this.logger,
    );
    this.views.push(view);
    return view;
  }

  failedEntry(consumer: ConsumerDefinition, eventId: string) {
    const view = this.dlqFor(consumer);
    return waitFor('the event in the failed set', async () =>
      (await view.list(consumer.name)).find((entry) => entry.eventId === eventId),
    );
  }

  async projectCount(name: string): Promise<number> {
    const result = await this.fixture.postgres.adminPool.query(
      'select 1 from projects where name = $1',
      [name],
    );
    return result.rowCount ?? 0;
  }

  async inboxCount(consumer: string): Promise<number> {
    const result = await this.fixture.postgres.adminPool.query(
      'select 1 from inbox_event where consumer = $1',
      [consumer],
    );
    return result.rowCount ?? 0;
  }

  /** Every key of one queue with its value as text: what Valkey could leak to anyone who can read it. */
  async dumpQueueKeys(consumer: string): Promise<Record<string, string>> {
    const redis = this.fixture.connection;
    const names = await redis.keys(`bull:${queueNameFor(consumer)}*`);
    const entries = await Promise.all(
      names.map(async (key) => {
        const type = await redis.type(key);
        const value =
          type === 'hash'
            ? await redis.hgetall(key)
            : type === 'list'
              ? await redis.lrange(key, 0, -1)
              : type === 'set'
                ? await redis.smembers(key)
                : type === 'zset'
                  ? await redis.zrange(key, 0, -1, 'WITHSCORES')
                  : type === 'stream'
                    ? await redis.xrange(key, '-', '+')
                    : await redis.get(key);
        return [key, JSON.stringify(value)] as const;
      }),
    );
    return Object.fromEntries(entries);
  }
}
