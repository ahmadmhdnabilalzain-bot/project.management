/**
 * Republishing to a consumer whose effect is outside the database: it has no inbox, so its job
 * row is what keeps a repeat harmless (ADR-0013 Amendments 2 and 3).
 */
import { workflowClosedV1 } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runWithRequestContext } from '../../src/platform/context/request-context.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { OutboxWindowReader } from '../../src/platform/events/republish/outbox-window.js';
import { republishEvents } from '../../src/platform/events/republish/republish.js';
import { effectConsumer, harness, jobRow, startEffectHarness } from './outside-effect-fixtures.js';
import { TENANT_A, validPayload, waitFor } from './support.js';

beforeAll(startEffectHarness);
afterAll(() => harness.stop());

const emitFor = (jobId: string): Promise<string> =>
  runWithRequestContext({ requestId: 'req-republish', tenantId: TENANT_A }, () =>
    harness.fixture.database.withTenant(TENANT_A, (tx) =>
      new Outbox().emit(tx, workflowClosedV1, {
        aggregateId: jobId,
        aggregateVersion: 1,
        payload: validPayload(),
        actor: { type: 'system' },
      }),
    ),
  );

async function jobWithEvent(status?: 'queued' | 'succeeded' | 'failed') {
  const id = crypto.randomUUID();
  if (status !== undefined) {
    await harness.fixture.postgres.adminPool.query(
      'insert into test_effect_job (id, tenant_id, status) values ($1, $2, $3)',
      [id, TENANT_A, status],
    );
  }
  return { id, eventId: await emitFor(id) };
}

describe('republishing to an outside-effect consumer', () => {
  it('runs a queued job once, leaves finished ones alone and dead-letters an event with none', async () => {
    const { consumer, calls } = effectConsumer(() => Promise.resolve('file-1'));
    const since = new Date(Date.now() - 60_000);
    const queued = await jobWithEvent('queued');
    const succeeded = await jobWithEvent('succeeded');
    const failed = await jobWithEvent('failed');
    const jobless = await jobWithEvent();
    await harness.startWorkers(consumer);
    const run = () =>
      republishEvents(
        {
          outbox: new OutboxWindowReader(harness.fixture.relayPool),
          transport: harness.transport,
          signingKeys: harness.keys,
          database: harness.fixture.database,
          logger: harness.logger,
          queueWaitingLimit: 10_000,
        },
        { consumer, since, execute: { reason: 'queue-data-lost' } },
      );
    const queue = harness.dlqFor(consumer);
    const settled = () =>
      waitFor('every delivery to end', async () => {
        const states = await Promise.all(
          [queued, succeeded, failed].map((job) =>
            harness.transport.jobState(consumer.name, job.eventId),
          ),
        );
        const dead = await queue.list(consumer.name);
        return states.every((state) => state === 'completed') && dead.length === 1
          ? dead
          : undefined;
      });

    await expect(run()).resolves.toMatchObject({ eligible: 4, sent: 4 });
    const dead = await settled();

    expect(calls.map((call) => call.effectId)).toEqual([`${consumer.name}:${queued.id}`]);
    expect(dead[0]).toMatchObject({ eventId: jobless.eventId });
    expect(dead[0]).toMatchObject({ reasonCode: 'HANDLER_NON_RETRYABLE' });
    expect(harness.logger.lines.some((line) => line.includes('JOB_NOT_FOUND'))).toBe(true);
    await expect(jobRow(queued.id)).resolves.toMatchObject({ status: 'succeeded' });
    await expect(jobRow(failed.id)).resolves.toMatchObject({ status: 'failed' });

    // As after a loss of Valkey's data: every job is sent again.
    await harness.fixture.connection.flushall();
    await expect(run()).resolves.toMatchObject({ eligible: 4, sent: 4 });
    await settled();

    expect(calls).toHaveLength(1);
  }, 60_000);
});
