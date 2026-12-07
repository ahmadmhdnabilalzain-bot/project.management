import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { projects } from '../../src/platform/database/schema/index.js';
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
import { EVENT_ERROR_CODES, EventError } from '../../src/platform/events/errors.js';
import {
  EVENT_METRICS,
  InMemoryEventMetrics,
} from '../../src/platform/events/observability/ports.js';
import { BullmqEventTransport } from '../../src/platform/events/relay/publisher.js';
import { queueNameFor } from '../../src/platform/events/subscriptions.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { exampleConsumer, recordIdOf } from './example-consumer.js';
import {
  type EventsFixture,
  recordingLogger,
  signedEnvelopeFor,
  startEventsFixture,
  waitFor,
} from './support.js';

/** Real PostgreSQL and Valkey, real BullMQ workers: the consumer runtime of ADR-0013 D4 and D5. */
let fixture: EventsFixture;
let transport: BullmqEventTransport;
const views: DeadLetterQueue[] = [];
const keys = new InMemoryEventKeys();
const logger = recordingLogger();
const metrics = new InMemoryEventMetrics();
const started: ConsumerWorkers[] = [];
const rawQueues: Queue[] = [];
/** Waits of 20 ms instead of 5 s, so a retry test finishes in a moment. */
const FAST_RETRY = { baseDelayMs: 20, jitter: 0 };

const startWorkers = async (...consumers: ConsumerDefinition[]): Promise<ConsumerWorkers> => {
  const workers = new ConsumerWorkers(createConsumerRegistry(consumers), {
    runtime: {
      database: fixture.database,
      keys: keys.verifyOnly(),
      clock: systemClock,
      logger,
      metrics,
    },
    workerFactory: bullmqWorkerFactory(fixture.connection),
    inspector: transport,
    logger,
    retryTiming: FAST_RETRY,
  });
  await workers.start();
  started.push(workers);
  return workers;
};

/** The operator's view of the failed set of the given consumers. */
const dlqFor = (...consumers: ConsumerDefinition[]): DeadLetterQueue => {
  const view = new DeadLetterQueue(
    createConsumerRegistry(consumers),
    bullmqFailedJobSource(fixture.connection),
    logger,
  );
  views.push(view);
  return view;
};

const projectCount = async (name: string): Promise<number> =>
  (await fixture.postgres.adminPool.query('select 1 from projects where name = $1', [name]))
    .rowCount ?? 0;

const inboxCount = async (consumer: string): Promise<number> =>
  (
    await fixture.postgres.adminPool.query('select 1 from inbox_event where consumer = $1', [
      consumer,
    ])
  ).rowCount ?? 0;

const failedEntry = (consumer: ConsumerDefinition, eventId: string) => {
  const view = dlqFor(consumer);
  return waitFor('the event in the failed set', async () =>
    (await view.list(consumer.name)).find((entry) => entry.eventId === eventId),
  );
};

beforeAll(async () => {
  keys.rotateTo('k1');
  fixture = await startEventsFixture();
  transport = new BullmqEventTransport(fixture.connection);
});

afterAll(async () => {
  await Promise.all(started.map((workers) => workers.close()));
  await Promise.all(rawQueues.map((queue) => queue.close()));
  await Promise.all(views.map((view) => view.close()));
  await transport.close();
  await fixture.stop();
});

describe('consumer workers against real Valkey and PostgreSQL', () => {
  it('two workers on one queue never process the same event (the example consumer)', async () => {
    const names = Array.from({ length: 30 }, () => crypto.randomUUID());
    const handled: string[] = [];
    const make = () =>
      exampleConsumer('runtime.two-workers', {
        handler: async ({ tx, event }) => {
          const id = recordIdOf(event.payload);
          handled.push(id);
          await new Promise((resolve) => setTimeout(resolve, 5));
          await tx.insert(projects).values({ tenantId: event.envelope.tenantId, name: id });
        },
      });
    await startWorkers(make());
    await startWorkers(make());
    const consumer = make();
    for (const id of names) {
      await transport.publish(
        consumer.name,
        await signedEnvelopeFor(consumer.name, keys, {
          payload: {
            workflow_instance_id: crypto.randomUUID(),
            record_ref: { type: 'submittal', id },
            template_key: '02.submittal_review',
            outcome: 'approved',
            cycle: 1,
          },
        }),
      );
    }

    await waitFor('every event handled', async () =>
      (await inboxCount(consumer.name)) === names.length ? true : undefined,
    );

    expect([...handled].sort()).toEqual([...names].sort());
    expect(await inboxCount(consumer.name)).toBe(names.length);
    for (const id of names) {
      expect(await projectCount(id)).toBe(1);
    }
  });

  it('retries a failing handler, then fails the event with HANDLER_RETRYABLE', async () => {
    let calls = 0;
    const consumer = exampleConsumer('runtime.retryable', {
      maxAttempts: 3,
      handler: () => {
        calls += 1;
        return Promise.reject(new Error('CANARY-HANDLER-DETAIL'));
      },
    });
    await startWorkers(consumer);
    const envelope = await signedEnvelopeFor(consumer.name, keys);
    await transport.publish(consumer.name, envelope);

    const entry = await failedEntry(consumer, envelope.eventId);

    expect(calls).toBe(3);
    expect(entry).toMatchObject({ reasonCode: 'HANDLER_RETRYABLE', attempts: 3 });
    expect(await inboxCount(consumer.name)).toBe(0);
    expect(
      metrics.read(EVENT_METRICS.consumerFailuresTotal, {
        consumer: consumer.name,
        event_type: 'workflow.closed.v1',
        reason: 'HANDLER_RETRYABLE',
      }),
    ).toBe(3);
    expect(logger.lines.some((line) => line.includes('event dead-lettered'))).toBe(true);
  });

  it('fails a non-retryable handler error at once with HANDLER_NON_RETRYABLE', async () => {
    let calls = 0;
    const consumer = exampleConsumer('runtime.non-retryable', {
      handler: () => {
        calls += 1;
        return Promise.reject(new EventError(EVENT_ERROR_CODES.handlerNonRetryable));
      },
    });
    await startWorkers(consumer);
    const envelope = await signedEnvelopeFor(consumer.name, keys);
    await transport.publish(consumer.name, envelope);

    const entry = await failedEntry(consumer, envelope.eventId);

    expect(calls).toBe(1);
    expect(entry).toMatchObject({ reasonCode: 'HANDLER_NON_RETRYABLE', attempts: 1 });
  });

  it('processes a redelivered event once', async () => {
    const consumer = exampleConsumer('runtime.redelivery');
    await startWorkers(consumer);
    const envelope = await signedEnvelopeFor(consumer.name, keys);
    const recordId = recordIdOf(envelope.payload);
    await transport.publish(consumer.name, envelope);
    await waitFor('the first delivery', async () =>
      (await inboxCount(consumer.name)) === 1 ? true : undefined,
    );

    const raw = new Queue(queueNameFor(consumer.name), { connection: fixture.connection });
    rawQueues.push(raw);
    await raw.add(envelope.eventType, envelope, { jobId: `${envelope.eventId}-again` });

    await waitFor('the duplicate acknowledged', () =>
      metrics.read(EVENT_METRICS.consumerOutcomesTotal, {
        consumer: consumer.name,
        outcome: 'duplicate',
      }),
    );
    expect(await projectCount(recordId)).toBe(1);
    expect(await inboxCount(consumer.name)).toBe(1);
  });

  it('fails an envelope with a bad signature with INVALID_ENVELOPE_SIGNATURE, and never runs the handler', async () => {
    let calls = 0;
    const consumer = exampleConsumer('runtime.bad-signature', {
      handler: () => {
        calls += 1;
        return Promise.resolve();
      },
    });
    await startWorkers(consumer);
    const signed = await signedEnvelopeFor(consumer.name, keys);
    const tampered = { ...signed, tenantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };
    await transport.publish(consumer.name, tampered);

    const entry = await failedEntry(consumer, signed.eventId);

    expect(entry).toMatchObject({ reasonCode: 'INVALID_ENVELOPE_SIGNATURE', attempts: 1 });
    expect(calls).toBe(0);
  });

  it('fails an event version the consumer did not subscribe to with UNKNOWN_EVENT_VERSION', async () => {
    let calls = 0;
    const consumer = exampleConsumer('runtime.unknown-version', {
      handler: () => {
        calls += 1;
        return Promise.resolve();
      },
    });
    await startWorkers(consumer);
    const envelope = await signedEnvelopeFor(consumer.name, keys, {
      eventType: 'workflow.closed.v2',
    });
    await transport.publish(consumer.name, envelope);

    const entry = await failedEntry(consumer, envelope.eventId);

    expect(entry).toMatchObject({ reasonCode: 'UNKNOWN_EVENT_VERSION', attempts: 1 });
    expect(calls).toBe(0);
  });

  it('requeues a failed event after the fix, and applies it once', async () => {
    let broken = true;
    const consumer = exampleConsumer('runtime.requeue', {
      handler: async ({ tx, event }) => {
        if (broken) {
          throw new EventError(EVENT_ERROR_CODES.handlerNonRetryable);
        }
        await tx.insert(projects).values({
          tenantId: event.envelope.tenantId,
          name: recordIdOf(event.payload),
        });
      },
    });
    await startWorkers(consumer);
    const view = dlqFor(consumer);
    const envelope = await signedEnvelopeFor(consumer.name, keys);
    const recordId = recordIdOf(envelope.payload);
    await transport.publish(consumer.name, envelope);
    await waitFor('the event in the failed set', async () =>
      (await view.list(consumer.name)).length === 1 ? true : undefined,
    );
    expect(await projectCount(recordId)).toBe(0);

    broken = false;
    const result = await view.requeue(consumer.name, { eventId: envelope.eventId });

    expect(result.requeued).toEqual([envelope.eventId]);
    await waitFor('the requeued event applied', async () =>
      (await projectCount(recordId)) === 1 ? true : undefined,
    );
    await waitFor('the failed set empty', async () =>
      (await view.list(consumer.name)).length === 0 ? true : undefined,
    );
    expect(await inboxCount(consumer.name)).toBe(1);
  });

  it('discards a failed event with a reason', async () => {
    const consumer = exampleConsumer('runtime.discard', {
      handler: () => Promise.reject(new EventError(EVENT_ERROR_CODES.handlerNonRetryable)),
    });
    await startWorkers(consumer);
    const view = dlqFor(consumer);
    const envelope = await signedEnvelopeFor(consumer.name, keys);
    await transport.publish(consumer.name, envelope);
    await waitFor('the event in the failed set', async () =>
      (await view.list(consumer.name)).length === 1 ? true : undefined,
    );

    await view.discard(consumer.name, envelope.eventId, 'test data, not needed');

    expect(await view.list(consumer.name)).toHaveLength(0);
  });
});
