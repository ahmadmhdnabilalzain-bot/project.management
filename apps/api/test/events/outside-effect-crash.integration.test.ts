import type { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  bullmqWorkerFactory,
  ConsumerWorkers,
} from '../../src/platform/events/consumers/consumer-workers.js';
import { createConsumerRegistry } from '../../src/platform/events/consumers/define-consumer.js';
import type { OutsideEffectConsumerDefinition } from '../../src/platform/events/consumers/outside-effect.js';
import type { ConsumerRuntime } from '../../src/platform/events/consumers/run-consumer.js';
import {
  effectConsumer,
  harness,
  jobRow,
  newJob,
  runtime,
  startEffectHarness,
} from './outside-effect-fixtures.js';
import { waitFor } from './support.js';

/** Short enough that BullMQ finds a dead worker's job within a second or so. */
const STALL_TIMING = { lockDuration: 1_000, stalledInterval: 500 };

beforeAll(startEffectHarness);
afterAll(() => harness.stop());

/**
 * One worker process that can be killed: its Valkey connection drops, so its lock is no longer
 * renewed, and nothing it still tries reaches the database.
 */
async function startProcess(consumer: OutsideEffectConsumerDefinition) {
  const connection = new Redis(harness.fixture.valkey.url, { maxRetriesPerRequest: null });
  const { database } = harness.fixture;
  let dead = false;
  const admit = (): void => {
    if (dead) {
      throw new Error('the process is dead');
    }
  };
  const mortal: ConsumerRuntime['database'] = {
    withTenant: async (tenantId, fn) => {
      admit();
      return database.withTenant(tenantId, fn);
    },
    withScope: async (scope, fn) => {
      admit();
      return database.withScope(scope, fn);
    },
  };
  const started: Worker[] = [];
  const factory = bullmqWorkerFactory(connection, STALL_TIMING);
  const workers = new ConsumerWorkers(createConsumerRegistry([consumer]), {
    runtime: runtime(mortal),
    workerFactory: (...args) => {
      const worker = factory(...args);
      started.push(worker as unknown as Worker);
      return worker;
    },
    inspector: harness.transport,
    logger: harness.logger,
  });
  await workers.start();
  return {
    async kill(): Promise<void> {
      dead = true;
      const closing = Promise.all(started.map((worker) => worker.close(true)));
      connection.disconnect();
      await closing;
    },
  };
}

describe('a job that keeps killing its worker', () => {
  it('is ended by the lease limit, not left running when BullMQ gives up on the stalls', async () => {
    // The effect never returns: each worker dies inside it.
    const { consumer, calls } = effectConsumer(() => new Promise<string>(() => undefined), {
      timeoutMs: 2_000,
      leaseMs: 2_500,
      maxExpiredLeases: 2,
    });
    const job = await newJob(consumer.name);
    let process = await startProcess(consumer);
    await harness.transport.publish(consumer.name, job.envelope);

    for (const life of [1, 2]) {
      await waitFor(`the effect of worker ${String(life)}`, () =>
        calls.length === life ? true : undefined,
      );
      await process.kill();
      process = await startProcess(consumer);
    }

    await harness.failedEntry(consumer, job.envelope.eventId);
    expect(await jobRow(job.id)).toMatchObject({
      status: 'failed',
      failure_code: 'LEASE_EXPIRED',
      expired_leases: 2,
    });
    expect(calls).toHaveLength(2);
    // Each new worker met the dead one's live lease first, and waited for it.
    expect(
      harness.logger.lines.filter((line) => line.includes('DELIVERY_DEFERRED')).length,
    ).toBeGreaterThanOrEqual(2);
    await process.kill();
  }, 60_000);
});
