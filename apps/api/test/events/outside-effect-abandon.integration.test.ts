/** A consumer is told that its job is given up: when no delivery is left, and not before. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EffectFailure } from '../../src/platform/events/consumers/effect-failure.js';
import {
  deliver,
  diesAfter,
  effectConsumer,
  expireLease,
  harness,
  newJob,
  startEffectHarness,
} from './outside-effect-fixtures.js';

beforeAll(startEffectHarness);
afterAll(() => harness.stop());

const watched = (failure: Error, maxExpiredLeases = 3) => {
  const abandoned: string[] = [];
  const { consumer, calls } = effectConsumer(() => Promise.reject(failure), {
    maxExpiredLeases,
    abandon: ({ jobId }) => {
      abandoned.push(jobId);
      return Promise.resolve();
    },
  });
  return { consumer, calls, abandoned };
};

describe('abandon', () => {
  const passing = new EffectFailure('STORE_DOWN', { retryable: true });

  it('is not called while an attempt is left, and is on the last one', async () => {
    const { consumer, abandoned } = watched(passing);
    const job = await newJob(consumer.name);

    await deliver(consumer, job.envelope, { attempt: 2 });
    expect(abandoned).toEqual([]);

    await deliver(consumer, job.envelope, { attempt: 3 });
    expect(abandoned).toEqual([job.id]);
  });

  it('is called at once for a failure that no retry can help', async () => {
    const { consumer, abandoned } = watched(
      new EffectFailure('CONTENT_REFUSED', { retryable: false }),
    );
    const job = await newJob(consumer.name);

    await deliver(consumer, job.envelope);

    expect(abandoned).toEqual([job.id]);
  });

  it('is called when the lease ran out too often', async () => {
    const { consumer, abandoned } = watched(passing, 1);
    const job = await newJob(consumer.name);
    await deliver(consumer, job.envelope, { database: diesAfter(1) });
    await expireLease(job.id);

    await deliver(consumer, job.envelope);

    expect(abandoned).toEqual([job.id]);
  });
});
