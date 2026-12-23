/** The queue counts and the oldest waiting age, read from a real Valkey. */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exampleConsumer } from './example-consumer.js';
import { RuntimeHarness } from './runtime-harness.js';
import { signedEnvelopeFor } from './support.js';

const h = new RuntimeHarness();

beforeAll(async () => {
  await h.start();
});

afterAll(async () => {
  await h.stop();
});

describe('queue statistics', () => {
  it('counts one failed and two waiting jobs, and reports the oldest of those waiting', async () => {
    const name = 'runtime.queue-stats';
    const consumer = exampleConsumer(name, {
      maxAttempts: 1,
      handler: async ({ tx }) => {
        await tx.execute(sql`select 1`);
        throw new Error('no');
      },
    });
    const workers = await h.startWorkers(consumer);
    const failing = await signedEnvelopeFor(name, h.keys);
    await h.transport.publish(name, failing);
    await h.failedEntry(consumer, failing.eventId);
    await workers.close();

    const before = Date.now();
    await h.transport.publish(name, await signedEnvelopeFor(name, h.keys));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const between = Date.now();
    await h.transport.publish(name, await signedEnvelopeFor(name, h.keys));

    const { [name]: stats } = await h.transport.queueStats([name]);

    expect(stats).toMatchObject({ wait: 2, active: 0, delayed: 0, failed: 1 });
    expect(stats?.oldestWaitingAtMs).toBeGreaterThanOrEqual(before);
    expect(stats?.oldestWaitingAtMs).toBeLessThan(between);
  });
});
