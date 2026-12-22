import { describe, expect, it } from 'vitest';
import { InMemoryEventKeys } from '../testing/in-memory-key-port.js';
import { ConsumerWorkers, type QueueWorkerOptions } from './consumer-workers.js';
import { createConsumerRegistry } from './define-consumer.js';
import { defineOutsideEffectConsumer } from './outside-effect.js';

const unreached = (): never => {
  throw new Error('no job runs in this test');
};
const silent = () => undefined;
const logger = { info: silent, warn: silent, error: silent };

describe('the stall limit of an outside-effect worker', () => {
  it('lies well above its lease limit, so that the lease limit ends the job', async () => {
    const consumer = defineOutsideEffectConsumer({
      name: 'delta.effect',
      module: 'workflow',
      subscribes: ['workflow.closed.v1'],
      ordering: 'none',
      runAs: { originalActor: true },
      jobs: { claim: unreached, finish: unreached },
      timeoutMs: 1_000,
      leaseMs: 2_000,
      maxExpiredLeases: 4,
      jobId: unreached,
      prepare: unreached,
      effect: unreached,
      record: unreached,
    });
    const options: QueueWorkerOptions[] = [];
    const workers = new ConsumerWorkers(createConsumerRegistry([consumer]), {
      runtime: {
        database: { withTenant: unreached, withScope: unreached },
        keys: new InMemoryEventKeys().verifyOnly(),
        clock: { now: () => new Date() },
        logger,
      },
      workerFactory: (_queueName, _processor, workerOptions) => {
        options.push(workerOptions);
        return { on: silent, close: () => Promise.resolve() };
      },
      inspector: {
        memoryReport: () =>
          Promise.resolve({
            maxmemoryPolicy: 'noeviction',
            maxmemoryBytes: 1,
            usedMemoryBytes: 0,
          }),
      },
      logger,
    });

    await workers.start();

    // Five stalls of room beyond the lease limit, for stalls that expire no lease.
    expect(options.map((each) => each.maxStalledCount)).toEqual([9]);
  });
});
