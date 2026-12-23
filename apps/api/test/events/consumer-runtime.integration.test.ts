import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { projects } from '../../src/platform/database/schema/index.js';
import { EVENT_ERROR_CODES, EventError } from '../../src/platform/events/errors.js';
import { EVENT_METRICS } from '../../src/platform/events/observability/ports.js';
import { queueNameFor } from '../../src/platform/events/subscriptions.js';
import { exampleConsumer, recordIdOf } from './example-consumer.js';
import { RuntimeHarness } from './runtime-harness.js';
import { signedEnvelopeFor, waitFor } from './support.js';

/** Real PostgreSQL and Valkey, real BullMQ workers: the consumer runtime of ADR-0013 D4 and D5. */
const h = new RuntimeHarness();
beforeAll(async () => {
  await h.start();
});
afterAll(async () => {
  await h.stop();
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
    await h.startWorkers(make());
    await h.startWorkers(make());
    const consumer = make();
    for (const id of names) {
      await h.transport.publish(
        consumer.name,
        await signedEnvelopeFor(consumer.name, h.keys, {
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
      (await h.inboxCount(consumer.name)) === names.length ? true : undefined,
    );

    expect([...handled].sort()).toEqual([...names].sort());
    expect(await h.inboxCount(consumer.name)).toBe(names.length);
    for (const id of names) {
      expect(await h.projectCount(id)).toBe(1);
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
    await h.startWorkers(consumer);
    const envelope = await signedEnvelopeFor(consumer.name, h.keys);
    await h.transport.publish(consumer.name, envelope);

    const entry = await h.failedEntry(consumer, envelope.eventId);

    expect(calls).toBe(3);
    expect(entry).toMatchObject({ reasonCode: 'HANDLER_RETRYABLE', attempts: 3 });
    expect(await h.inboxCount(consumer.name)).toBe(0);
    expect(
      h.metrics.read(EVENT_METRICS.consumerFailuresTotal, {
        consumer: consumer.name,
        event_type: 'workflow.closed.v1',
        reason: 'HANDLER_RETRYABLE',
      }),
    ).toBe(3);
    expect(h.logger.lines.some((line) => line.includes('event dead-lettered'))).toBe(true);
  });

  it('fails a non-retryable handler error at once with HANDLER_NON_RETRYABLE', async () => {
    let calls = 0;
    const consumer = exampleConsumer('runtime.non-retryable', {
      handler: () => {
        calls += 1;
        return Promise.reject(new EventError(EVENT_ERROR_CODES.handlerNonRetryable));
      },
    });
    await h.startWorkers(consumer);
    const envelope = await signedEnvelopeFor(consumer.name, h.keys);
    await h.transport.publish(consumer.name, envelope);

    const entry = await h.failedEntry(consumer, envelope.eventId);

    expect(calls).toBe(1);
    expect(entry).toMatchObject({ reasonCode: 'HANDLER_NON_RETRYABLE', attempts: 1 });
  });

  it('processes a redelivered event once', async () => {
    const consumer = exampleConsumer('runtime.redelivery');
    await h.startWorkers(consumer);
    const envelope = await signedEnvelopeFor(consumer.name, h.keys);
    const recordId = recordIdOf(envelope.payload);
    await h.transport.publish(consumer.name, envelope);
    await waitFor('the first delivery', async () =>
      (await h.inboxCount(consumer.name)) === 1 ? true : undefined,
    );

    const raw = new Queue(queueNameFor(consumer.name), { connection: h.fixture.connection });
    h.rawQueues.push(raw);
    await raw.add(envelope.eventType, envelope, { jobId: `${envelope.eventId}-again` });

    await waitFor('the duplicate acknowledged', () =>
      h.metrics.read(EVENT_METRICS.consumerOutcomesTotal, {
        consumer: consumer.name,
        outcome: 'duplicate',
      }),
    );
    expect(await h.projectCount(recordId)).toBe(1);
    expect(await h.inboxCount(consumer.name)).toBe(1);
  });

  it('fails an envelope with a bad signature with INVALID_ENVELOPE_SIGNATURE, and never runs the handler', async () => {
    let calls = 0;
    const consumer = exampleConsumer('runtime.bad-signature', {
      handler: () => {
        calls += 1;
        return Promise.resolve();
      },
    });
    await h.startWorkers(consumer);
    const signed = await signedEnvelopeFor(consumer.name, h.keys);
    const tampered = { ...signed, tenantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };
    await h.transport.publish(consumer.name, tampered);

    const entry = await h.failedEntry(consumer, signed.eventId);

    expect(entry).toMatchObject({ reasonCode: 'INVALID_ENVELOPE_SIGNATURE', attempts: 1 });
    expect(calls).toBe(0);
  });

  it('dead-letters an unknown event version with UNKNOWN_EVENT_VERSION once its attempts are used up', async () => {
    let calls = 0;
    const consumer = exampleConsumer('runtime.unknown-version', {
      handler: () => {
        calls += 1;
        return Promise.resolve();
      },
    });
    await h.startWorkers(consumer);
    const envelope = await signedEnvelopeFor(consumer.name, h.keys, {
      eventType: 'workflow.closed.v2',
    });
    await h.transport.publish(consumer.name, envelope);

    const entry = await h.failedEntry(consumer, envelope.eventId);

    expect(entry).toMatchObject({ reasonCode: 'UNKNOWN_EVENT_VERSION', attempts: 3 });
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
    await h.startWorkers(consumer);
    const view = h.dlqFor(consumer);
    const envelope = await signedEnvelopeFor(consumer.name, h.keys);
    const recordId = recordIdOf(envelope.payload);
    await h.transport.publish(consumer.name, envelope);
    await waitFor('the event in the failed set', async () =>
      (await view.list(consumer.name)).length === 1 ? true : undefined,
    );
    expect(await h.projectCount(recordId)).toBe(0);

    broken = false;
    const result = await view.requeue(consumer.name, { eventId: envelope.eventId });

    expect(result.requeued).toEqual([envelope.eventId]);
    await waitFor('the requeued event applied', async () =>
      (await h.projectCount(recordId)) === 1 ? true : undefined,
    );
    await waitFor('the failed set empty', async () =>
      (await view.list(consumer.name)).length === 0 ? true : undefined,
    );
    expect(await h.inboxCount(consumer.name)).toBe(1);
  });

  it('discards a failed event with a reason', async () => {
    const consumer = exampleConsumer('runtime.discard', {
      handler: () => Promise.reject(new EventError(EVENT_ERROR_CODES.handlerNonRetryable)),
    });
    await h.startWorkers(consumer);
    const view = h.dlqFor(consumer);
    const envelope = await signedEnvelopeFor(consumer.name, h.keys);
    await h.transport.publish(consumer.name, envelope);
    await waitFor('the event in the failed set', async () =>
      (await view.list(consumer.name)).length === 1 ? true : undefined,
    );

    await view.discard(consumer.name, envelope.eventId, 'test data, not needed');

    expect(await view.list(consumer.name)).toHaveLength(0);
  });
});
