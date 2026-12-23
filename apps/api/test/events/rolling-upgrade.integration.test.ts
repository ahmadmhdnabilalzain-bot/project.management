/**
 * A rolling upgrade: an old worker takes an event type it does not know yet. It must not
 * dead-letter it at once, so the new worker applies it, once.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineConsumer } from '../../src/platform/events/consumers/define-consumer.js';
import { exampleConsumer } from './example-consumer.js';
import { RuntimeHarness } from './runtime-harness.js';
import { signedEnvelopeFor, waitFor } from './support.js';

const h = new RuntimeHarness();

beforeAll(async () => {
  await h.start();
});

afterAll(async () => {
  await h.stop();
});

describe('an event type the running worker does not know yet', () => {
  it('is retried, and applied once by the worker that knows it', async () => {
    const name = 'runtime.rolling-upgrade';
    let applied = 0;
    // The old release: the same queue, but this event type is not one it knows.
    const older = defineConsumer({
      name,
      module: 'workflow',
      subscribes: ['progress.node_certified.v1'],
      ordering: 'none',
      runAs: { systemCapability: 'test.record' },
      handler: () => Promise.resolve(),
    });
    const newer = exampleConsumer(name, {
      handler: async ({ tx }) => {
        await tx.execute(sql`select 1`);
        applied += 1;
      },
    });
    const old = await h.startWorkers(older);
    const envelope = await signedEnvelopeFor(name, h.keys);
    await h.transport.publish(name, envelope);
    await waitFor('the old worker refused it once', () =>
      Promise.resolve(h.logger.lines.find((line) => line.includes('UNKNOWN_EVENT_VERSION'))),
    );
    await old.close();

    await h.startWorkers(newer);

    await waitFor('the new worker applied it', () => Promise.resolve(applied === 1 || undefined));
    await expect(h.dlqFor(newer).list(name)).resolves.toEqual([]);
    await expect(h.inboxCount(name)).resolves.toBe(1);
  });
});
