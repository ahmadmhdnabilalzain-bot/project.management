import type { EventEnvelope } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool } from '../../src/platform/database/create-pool.js';
import { Database } from '../../src/platform/database/database.js';
import { EffectFailure } from '../../src/platform/events/consumers/effect-failure.js';
import {
  CANARY,
  deliver,
  effectConsumer,
  harness,
  jobRow,
  newJob,
  startEffectHarness,
} from './outside-effect-fixtures.js';
import { TENANT_A, waitFor } from './support.js';

beforeAll(startEffectHarness);
afterAll(() => harness.stop());

describe('a failing effect', () => {
  it('releases the job after a transient failure, with its code and no content', async () => {
    const { consumer } = effectConsumer(() =>
      Promise.reject(Object.assign(new Error(CANARY), { code: 'RENDERER_BUSY', retryable: true })),
    );
    const job = await newJob(consumer.name);

    expect(await deliver(consumer, job.envelope)).toBe('HANDLER_RETRYABLE');

    expect(await jobRow(job.id)).toMatchObject({
      status: 'queued',
      failure_code: 'RENDERER_BUSY',
      lease_token: null,
    });
    expect(harness.logger.lines.some((line) => line.includes('RENDERER_BUSY'))).toBe(true);
    expect(harness.logger.lines.join('\n')).not.toContain(CANARY);
  });

  it('ends the job as failed after a permanent failure', async () => {
    const { consumer, calls } = effectConsumer(() =>
      Promise.reject(new EffectFailure('CONTENT_REFUSED', { retryable: false })),
    );
    const job = await newJob(consumer.name);

    expect(await deliver(consumer, job.envelope)).toBe('HANDLER_NON_RETRYABLE');
    expect(await jobRow(job.id)).toMatchObject({
      status: 'failed',
      failure_code: 'CONTENT_REFUSED',
    });
    expect(await deliver(consumer, job.envelope)).toBe('duplicate');
    expect(calls).toHaveLength(1);
  });

  it('leaves the job queued when the last attempt fails transiently', async () => {
    const { consumer } = effectConsumer(() => Promise.reject(new Error(CANARY)));
    const job = await newJob(consumer.name);

    expect(await deliver(consumer, job.envelope, { attempt: 3 })).toBe('HANDLER_RETRYABLE');

    expect(await jobRow(job.id)).toMatchObject({
      status: 'queued',
      failure_code: 'HANDLER_RETRYABLE',
      lease_token: null,
    });
  });

  it.each([
    [
      'one that listens to its signal',
      (signal: AbortSignal) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            reject(new Error('aborted'));
          });
        }),
    ],
    ['one that ignores it', () => new Promise<string>(() => undefined)],
  ])('aborts an effect at its timeout: %s', async (_label, effect) => {
    const { consumer, calls } = effectConsumer(({ signal }) => effect(signal), {
      timeoutMs: 100,
    });
    const job = await newJob(consumer.name);

    expect(await deliver(consumer, job.envelope)).toBe('HANDLER_RETRYABLE');

    expect(calls[0]?.signal.aborted).toBe(true);
    expect(await jobRow(job.id)).toMatchObject({
      status: 'queued',
      failure_code: 'EFFECT_TIMEOUT',
    });
  });

  it('holds no pooled connection and no transaction while the effect runs', async () => {
    const single = new Database(
      createPool(
        {
          url: harness.fixture.postgres.urlFor('pm_app'),
          poolMax: 1,
          connectTimeoutMs: 1_000,
          statementTimeoutMs: 5_000,
        },
        () => undefined,
      ),
      5_000,
    );
    let open: number | undefined;
    const { consumer } = effectConsumer(async () => {
      // With one connection in the pool this only works if the delivery gave it back.
      await single.withTenant(TENANT_A, (tx) => tx.execute(sql`select 1`));
      const { rows } = await harness.fixture.postgres.adminPool.query(
        "select 1 from pg_stat_activity where usename = 'pm_app' and state like 'idle in trans%'",
      );
      open = rows.length;
      return 'done';
    });
    const job = await newJob(consumer.name);

    expect(await deliver(consumer, job.envelope, { database: single })).toBe('applied');
    expect(open).toBe(0);
    await single.onApplicationShutdown();
  });
});

describe('through BullMQ', () => {
  const publish = async (name: string, envelope: EventEnvelope) => {
    await harness.transport.publish(name, envelope);
  };

  it('delays a delivery that meets a live lease, without spending an attempt, then takes over', async () => {
    // One attempt: a deferral that counted as a failure would dead-letter the event.
    const { consumer, calls } = effectConsumer(() => Promise.resolve('done'), { maxAttempts: 1 });
    const job = await newJob(consumer.name);
    await harness.fixture.postgres.adminPool.query(
      `update test_effect_job set status = 'running', lease_token = gen_random_uuid(),
         lease_until = now() + interval '1500 milliseconds' where id = $1`,
      [job.id],
    );
    await harness.startWorkers(consumer);

    await publish(consumer.name, job.envelope);

    await waitFor('the job to succeed', async () =>
      (await jobRow(job.id)).status === 'succeeded' ? true : undefined,
    );
    expect(calls).toHaveLength(1);
    expect((await jobRow(job.id)).expired_leases).toBe(1);
    expect(await harness.dlqFor(consumer).list(consumer.name)).toEqual([]);
  });

  it('dead-letters a permanent failure, so the failed-job metrics show it', async () => {
    const { consumer } = effectConsumer(() =>
      Promise.reject(new EffectFailure('CONTENT_REFUSED', { retryable: false })),
    );
    const job = await newJob(consumer.name);
    await harness.startWorkers(consumer);

    await publish(consumer.name, job.envelope);

    const entry = await harness.failedEntry(consumer, job.envelope.eventId);
    expect(entry.reasonCode).toBe('HANDLER_NON_RETRYABLE');
    expect((await jobRow(job.id)).status).toBe('failed');
  });

  it('dead-letters an outage that outlasts the attempts, and a requeue resumes the job', async () => {
    let down = true;
    const { consumer } = effectConsumer(
      () =>
        down
          ? Promise.reject(new EffectFailure('RENDERER_DOWN', { retryable: true }))
          : Promise.resolve('done'),
      { maxAttempts: 2 },
    );
    const job = await newJob(consumer.name);
    await harness.startWorkers(consumer);

    await publish(consumer.name, job.envelope);
    await harness.failedEntry(consumer, job.envelope.eventId);
    expect(await jobRow(job.id)).toMatchObject({
      status: 'queued',
      failure_code: 'RENDERER_DOWN',
    });
    expect(
      harness.logger.lines.some(
        (line) => line.includes('event dead-lettered') && line.includes(consumer.name),
      ),
    ).toBe(true);

    down = false;
    await harness.dlqFor(consumer).requeue(consumer.name, { eventId: job.envelope.eventId });

    await waitFor('the job to succeed', async () =>
      (await jobRow(job.id)).status === 'succeeded' ? true : undefined,
    );
  });
});
