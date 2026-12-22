import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DeliveryDeferred,
  EffectFailure,
} from '../../src/platform/events/consumers/effect-failure.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import {
  CANARY,
  deliver,
  diesAfter,
  effectConsumer,
  expireLease,
  gate,
  harness,
  jobRow,
  newJob,
  runtime,
  startEffectHarness,
} from './outside-effect-fixtures.js';
import { signedEnvelopeFor, TENANT_A, waitFor } from './support.js';

const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const GONE_TENANT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

beforeAll(startEffectHarness);
afterAll(() => harness.stop());

const setRow = (id: string, assignments: string) =>
  harness.fixture.postgres.adminPool.query(
    `update test_effect_job set ${assignments} where id = $1`,
    [id],
  );

describe('an outside-effect delivery', () => {
  it('claims, runs the effect with a stable id, and records the result once', async () => {
    const { consumer, calls, records } = effectConsumer(() => Promise.resolve('file-1'));
    const job = await newJob(consumer.name);

    expect(await deliver(consumer, job.envelope)).toBe('applied');
    expect(await deliver(consumer, job.envelope)).toBe('duplicate');

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      effectId: `${consumer.name}:${job.id}`,
      input: `input-of-${job.id}`,
    });
    expect(records).toEqual(['file-1']);
    expect(await jobRow(job.id)).toMatchObject({
      status: 'succeeded',
      result: 'file-1',
      lease_token: null,
      failure_code: null,
    });
  });

  it('runs one effect for deliveries that arrive at the same time', async () => {
    const hold = gate();
    const { consumer, calls } = effectConsumer(() => hold.opened.then(() => 'done'));
    const job = await newJob(consumer.name);

    const deliveries = [1, 2, 3, 4].map(() => deliver(consumer, job.envelope));
    let settled = 0;
    deliveries.forEach((delivery) => void delivery.then(() => (settled += 1)));
    await waitFor('the other deliveries to step aside', () => (settled === 3 ? true : undefined));
    hold.open();

    expect((await Promise.all(deliveries)).sort()).toEqual([
      'applied',
      'deferred',
      'deferred',
      'deferred',
    ]);
    expect(calls).toHaveLength(1);
  });

  it('asks a delivery that meets a live lease to come back when it has run out', async () => {
    const hold = gate();
    const { consumer, calls } = effectConsumer(() => hold.opened.then(() => 'done'));
    const job = await newJob(consumer.name);
    const holder = deliver(consumer, job.envelope);
    await waitFor('the effect to start', () => (calls.length === 1 ? true : undefined));

    const deferred = await runConsumerDelivery(runtime(), consumer, job.envelope).catch(
      (error: unknown) => error,
    );

    expect(deferred).toBeInstanceOf(DeliveryDeferred);
    expect((deferred as DeliveryDeferred).delayMs).toBeGreaterThan(50_000);
    expect((deferred as DeliveryDeferred).delayMs).toBeLessThanOrEqual(61_000);
    hold.open();
    await holder;
  });

  it('does not let a delivery whose lease was taken over record, while the new holder runs', async () => {
    const first = gate();
    const second = gate();
    let attempts = 0;
    const { consumer, calls, records } = effectConsumer(() => {
      attempts += 1;
      return attempts === 1 ? first.opened.then(() => 'stale') : second.opened.then(() => 'fresh');
    });
    const job = await newJob(consumer.name);
    const slow = deliver(consumer, job.envelope);
    await waitFor('the first effect', () => (calls.length === 1 ? true : undefined));
    await expireLease(job.id);
    const taker = deliver(consumer, job.envelope);
    await waitFor('the second effect', () => (calls.length === 2 ? true : undefined));

    first.open();
    expect(await slow).toBe('duplicate');
    expect(records).toEqual([]);
    expect(await jobRow(job.id)).toMatchObject({ status: 'running', result: null });

    second.open();
    expect(await taker).toBe('applied');
    expect(await jobRow(job.id)).toMatchObject({
      status: 'succeeded',
      result: 'fresh',
      expired_leases: 1,
    });
  });

  it('does not let a taken-over delivery record its failure either', async () => {
    const first = gate();
    const second = gate();
    let attempts = 0;
    const { consumer, calls } = effectConsumer(async () => {
      attempts += 1;
      if (attempts === 1) {
        await first.opened;
        throw new EffectFailure('CONTENT_REFUSED', { retryable: false });
      }
      await second.opened;
      return 'fresh';
    });
    const job = await newJob(consumer.name);
    const slow = deliver(consumer, job.envelope);
    await waitFor('the first effect', () => (calls.length === 1 ? true : undefined));
    await expireLease(job.id);
    const taker = deliver(consumer, job.envelope);
    await waitFor('the second effect', () => (calls.length === 2 ? true : undefined));

    first.open();
    expect(await slow).toBe('duplicate');
    expect(await jobRow(job.id)).toMatchObject({ status: 'running', failure_code: null });
    second.open();
    expect(await taker).toBe('applied');
  });

  it.each([
    ['its row may be read but not updated', "result = 'frozen'"],
    ['it is running with no lease end', "status = 'running', lease_token = gen_random_uuid()"],
  ])('dead-letters a job nothing can claim: %s', async (_cause, assignments) => {
    const { consumer, calls } = effectConsumer(() => Promise.resolve('done'));
    const job = await newJob(consumer.name);
    await setRow(job.id, assignments);

    expect(await deliver(consumer, job.envelope)).toBe('HANDLER_NON_RETRYABLE');

    expect(calls).toHaveLength(0);
    expect(harness.logger.lines.some((line) => line.includes('JOB_NOT_CLAIMABLE'))).toBe(true);
  });

  it('claims a job that was released between its two looks at the row', async () => {
    const { consumer } = effectConsumer(() => Promise.resolve('done'));
    const job = await newJob(consumer.name);
    await setRow(
      job.id,
      "status = 'running', lease_token = gen_random_uuid(), lease_until = now() + interval '1 hour'",
    );
    let statements = 0;

    const claim = await harness.fixture.database.withTenant(TENANT_A, (tx) => {
      const releasedAfterTheFirst = {
        execute: async (query: Parameters<typeof tx.execute>[0]) => {
          const result = await tx.execute(query);
          statements += 1;
          if (statements === 1) {
            await setRow(job.id, "status = 'queued', lease_token = null, lease_until = null");
          }
          return result;
        },
      } as unknown as typeof tx;
      return consumer.jobs.claim(releasedAfterTheFirst, {
        jobId: job.id,
        token: crypto.randomUUID(),
        leaseMs: 60_000,
      });
    });

    expect(claim).toEqual({ status: 'claimed', expiredLeases: 0 });
  });

  it('acknowledges an event of a tenant that is gone', async () => {
    const { consumer, calls } = effectConsumer(() => Promise.resolve('done'));
    const orphan = await signedEnvelopeFor(consumer.name, harness.keys, { tenantId: GONE_TENANT });

    expect(await deliver(consumer, orphan)).toBe('tenant_gone');
    expect(harness.logger.lines.some((line) => line.includes('TENANT_GONE'))).toBe(true);

    expect(calls).toHaveLength(0);
  });

  it('dead-letters an event whose job it cannot see, such as one of another tenant', async () => {
    const { consumer, calls } = effectConsumer(() => Promise.resolve('done'));
    const job = await newJob(consumer.name);
    await harness.fixture.postgres.adminPool.query(
      "insert into tenants (id, name) values ($1, 'Tenant B') on conflict do nothing",
      [TENANT_B],
    );
    const foreign = await signedEnvelopeFor(consumer.name, harness.keys, {
      aggregateId: job.id,
      tenantId: TENANT_B,
    });

    expect(await deliver(consumer, foreign)).toBe('HANDLER_NON_RETRYABLE');
    expect(harness.logger.lines.some((line) => line.includes('JOB_NOT_FOUND'))).toBe(true);

    expect(calls).toHaveLength(0);
    expect((await jobRow(job.id)).status).toBe('queued');
  });
});

describe('a crash between two steps', () => {
  it.each([
    { when: 'before the claim', alive: 0, ran: 0, left: 'queued' },
    { when: 'between claim and preparation', alive: 1, ran: 0, left: 'running' },
    { when: 'between the effect and its record', alive: 2, ran: 1, left: 'running' },
  ])('$when: a later delivery finishes the job', async ({ alive, ran, left }) => {
    const { consumer, calls, records } = effectConsumer(() => Promise.resolve('done'));
    const job = await newJob(consumer.name);

    await deliver(consumer, job.envelope, { database: diesAfter(alive) });
    expect(calls).toHaveLength(ran);
    expect((await jobRow(job.id)).status).toBe(left);

    if (left === 'running') {
      expect(await deliver(consumer, job.envelope)).toBe('deferred');
      await expireLease(job.id);
    }
    expect(await deliver(consumer, job.envelope)).toBe('applied');
    expect(calls).toHaveLength(ran + 1);
    expect(new Set(calls.map((call) => call.effectId)).size).toBe(1);
    expect(records).toEqual(['done']);
    expect((await jobRow(job.id)).status).toBe('succeeded');
  });

  it('after the record committed and before the acknowledgement: nothing runs again', async () => {
    const { consumer, calls, records } = effectConsumer(() => Promise.resolve('done'));
    const job = await newJob(consumer.name);
    expect(await deliver(consumer, job.envelope)).toBe('applied');

    expect(await deliver(consumer, job.envelope, { attempt: 2 })).toBe('duplicate');

    expect(calls).toHaveLength(1);
    expect(records).toHaveLength(1);
  });

  it('a record that fails commits neither the status nor the record, and is retried', async () => {
    let failing = true;
    const { consumer } = effectConsumer(() => Promise.resolve('done'), {
      record: async ({ tx, jobId }) => {
        await tx.execute(sql`update test_effect_job set result = 'half' where id = ${jobId}`);
        if (failing) {
          throw new Error(CANARY);
        }
      },
    });
    const job = await newJob(consumer.name);

    expect(await deliver(consumer, job.envelope)).toBe('HANDLER_RETRYABLE');
    expect(await jobRow(job.id)).toMatchObject({
      status: 'queued',
      result: null,
      lease_token: null,
    });

    failing = false;
    expect(await deliver(consumer, job.envelope, { attempt: 2 })).toBe('applied');
  });

  it('ends a job whose lease ran out too often, and does not run the effect again', async () => {
    const { consumer, calls } = effectConsumer(() => Promise.resolve('done'), {
      maxExpiredLeases: 2,
    });
    const job = await newJob(consumer.name);
    for (const expected of ['running', 'running']) {
      await deliver(consumer, job.envelope, { database: diesAfter(1) });
      expect((await jobRow(job.id)).status).toBe(expected);
      await expireLease(job.id);
    }

    expect(await deliver(consumer, job.envelope)).toBe('HANDLER_NON_RETRYABLE');

    expect(calls).toHaveLength(0);
    expect(await jobRow(job.id)).toMatchObject({
      status: 'failed',
      failure_code: 'LEASE_EXPIRED',
      expired_leases: 2,
      lease_token: null,
    });
    expect(harness.logger.lines.some((line) => line.includes('LEASE_EXPIRED'))).toBe(true);
  });
});
