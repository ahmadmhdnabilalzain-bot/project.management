import { workflowClosedV1 } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { projects } from '../../src/platform/database/schema/index.js';
import { EVENT_ERROR_CODES, EventError } from '../../src/platform/events/errors.js';
import { exampleConsumer, recordIdOf } from './example-consumer.js';
import { RuntimeHarness } from './runtime-harness.js';
import { signedEnvelopeFor, waitFor } from './support.js';

/** What a poison event and a handler's secrets do to the queue and to Valkey (ADR-0013 D5, ET-09, ET-17). */
const h = new RuntimeHarness();
beforeAll(async () => {
  await h.start();
});
afterAll(async () => {
  await h.stop();
});

describe('poison events and raw Valkey contents', () => {
  it('runs the next good event after a poison event has gone to the failed set', async () => {
    const poisonId = crypto.randomUUID();
    const goodId = crypto.randomUUID();
    const consumer = exampleConsumer('runtime.poison-then-good', {
      handler: async ({ tx, event }) => {
        const id = recordIdOf(event.payload);
        if (id === poisonId) {
          throw new EventError(EVENT_ERROR_CODES.handlerNonRetryable);
        }
        await tx.insert(projects).values({ tenantId: event.envelope.tenantId, name: id });
      },
    });
    await h.startWorkers(consumer);
    const payloadFor = (id: string) => ({
      workflow_instance_id: crypto.randomUUID(),
      record_ref: { type: 'submittal', id },
      template_key: '02.submittal_review',
      outcome: 'approved' as const,
      cycle: 1,
    });
    const poison = await signedEnvelopeFor(consumer.name, h.keys, {
      payload: payloadFor(poisonId),
    });
    const good = await signedEnvelopeFor(consumer.name, h.keys, { payload: payloadFor(goodId) });
    await h.transport.publish(consumer.name, poison);
    await h.transport.publish(consumer.name, good);

    await waitFor('the good event applied', async () =>
      (await h.projectCount(goodId)) === 1 ? true : undefined,
    );
    const entry = await h.failedEntry(consumer, poison.eventId);

    expect(entry.reasonCode).toBe('HANDLER_NON_RETRYABLE');
    expect(await h.projectCount(poisonId)).toBe(0);
    expect(await h.inboxCount(consumer.name)).toBe(1);
  });

  it('leaves nothing of the handler or the payload in Valkey beyond the signed envelope (canary)', async () => {
    const canary = 'CANARY-RAW-KEYS-9f3a';
    const consumer = exampleConsumer('runtime.raw-keys', {
      maxAttempts: 2,
      handler: () => Promise.reject(new Error(canary, { cause: new Error(`${canary}-cause`) })),
    });
    await h.startWorkers(consumer);
    const envelope = await signedEnvelopeFor(consumer.name, h.keys);
    await h.transport.publish(consumer.name, envelope);
    await h.failedEntry(consumer, envelope.eventId);

    const dump = await h.dumpQueueKeys(consumer.name);
    const everything = Object.entries(dump)
      .map(([key, value]) => `${key} ${value}`)
      .join('\n');

    expect(Object.keys(dump).length).toBeGreaterThan(0);
    expect(everything).not.toContain(canary);
    const jobKey = Object.keys(dump).find((key) => key.endsWith(`:${envelope.eventId}`));
    const job = JSON.parse(dump[jobKey ?? ''] ?? '{}') as Record<string, string>;
    expect(job['failedReason']).toBe('HANDLER_RETRYABLE');
    // A handler returns nothing, so BullMQ stores no return value (absent, or JSON null).
    expect(job['returnvalue'] === undefined || job['returnvalue'] === 'null').toBe(true);
    const stored = JSON.parse(job['data'] ?? '{}') as { payload: Record<string, unknown> };
    expect(Object.keys(stored.payload).sort()).toEqual(
      Object.keys(workflowClosedV1.payload.shape).sort(),
    );
  });
});
