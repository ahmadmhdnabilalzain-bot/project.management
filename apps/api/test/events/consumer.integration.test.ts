import { workflowClosedV1, type EventEnvelope } from '@pm/contracts';
import { Queue, Worker } from 'bullmq';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runWithRequestContext } from '../../src/platform/context/request-context.js';
import { createPool } from '../../src/platform/database/create-pool.js';
import { Database } from '../../src/platform/database/database.js';
import { projects, tenants } from '../../src/platform/database/schema/index.js';
import { systemClock } from '../../src/platform/events/clock.js';
import {
  createConsumerRegistry,
  defineConsumer,
  type ConsumerDefinition,
} from '../../src/platform/events/consumers/define-consumer.js';
import type { ConsumerHandler } from '../../src/platform/events/consumers/handler.js';
import {
  runConsumerDelivery,
  type ConsumerRuntime,
} from '../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope, type EnvelopeFields } from '../../src/platform/events/envelope.js';
import { InMemoryEventMetrics } from '../../src/platform/events/observability/ports.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { BullmqEventTransport } from '../../src/platform/events/relay/publisher.js';
import { PgRelayStore } from '../../src/platform/events/relay/relay-store.js';
import { EventRelay } from '../../src/platform/events/relay/relay.js';
import { queueNameFor } from '../../src/platform/events/subscriptions.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import {
  type PostgresFixture,
  type ValkeyFixture,
  startPostgres,
  startValkey,
} from '../support/infrastructure.js';

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const GONE_TENANT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CANARY = 'CANARY-8f3a-handler-saw-this';

let postgres: PostgresFixture;
let valkey: ValkeyFixture;
let database: Database;
let relayPool: pg.Pool;
let connection: Redis;
const keys = new InMemoryEventKeys();
const logLines: string[] = [];
const logger = {
  info: (fields: Record<string, unknown>, message: string) =>
    logLines.push(JSON.stringify({ fields, message })),
  warn: (fields: Record<string, unknown>, message: string) =>
    logLines.push(JSON.stringify({ fields, message })),
  error: (fields: Record<string, unknown>, message: string) =>
    logLines.push(JSON.stringify({ fields, message })),
};

const consumerWith = (handler: ConsumerHandler, name = 'alpha.applier'): ConsumerDefinition =>
  defineConsumer({
    name,
    subscribes: ['workflow.closed.v1'],
    ordering: 'none',
    runAs: { systemCapability: 'test.apply' },
    handler,
  });

const runtime = (): ConsumerRuntime => ({
  database,
  keys: keys.verifyOnly(),
  clock: systemClock,
  logger,
  metrics: new InMemoryEventMetrics(),
});

const validPayload = () => ({
  workflow_instance_id: crypto.randomUUID(),
  record_ref: { type: 'submittal', id: crypto.randomUUID() },
  template_key: '02.submittal_review',
  outcome: 'approved' as const,
  cycle: 1,
});

const envelopeFor = (
  consumer: ConsumerDefinition,
  overrides: Partial<EnvelopeFields> = {},
): Promise<EventEnvelope> =>
  signEnvelope(
    {
      eventId: crypto.randomUUID(),
      eventType: 'workflow.closed.v1',
      consumer: consumer.name,
      tenantId: TENANT_A,
      projectId: null,
      aggregateType: 'workflow_instance',
      aggregateId: crypto.randomUUID(),
      aggregateVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: 'req-consumer',
      causationId: null,
      traceparent: null,
      tracestate: null,
      actor: { type: 'system', id: null },
      rulePackVersion: null,
      payload: validPayload(),
      ...overrides,
    },
    keys,
  );

const inboxRows = async (eventId: string) =>
  (
    await postgres.adminPool.query<{ consumer: string; tenant_id: string; outcome: string }>(
      'select consumer, tenant_id, outcome from inbox_event where event_id = $1',
      [eventId],
    )
  ).rows;

const failureMessage = async (attempt: Promise<unknown>): Promise<Error> => {
  try {
    await attempt;
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }
  }
  throw new Error('expected the delivery to fail');
};

beforeAll(async () => {
  keys.rotateTo('k1');
  postgres = await startPostgres();
  valkey = await startValkey();
  await drizzle(postgres.adminPool)
    .insert(tenants)
    .values([
      { id: TENANT_A, name: 'Tenant A' },
      { id: TENANT_B, name: 'Tenant B' },
    ]);
  const poolSettings = { poolMax: 6, connectTimeoutMs: 5_000, statementTimeoutMs: 10_000 };
  const onError = (error: Error): void => {
    throw error;
  };
  database = new Database(createPool({ url: postgres.urlFor('pm_app'), ...poolSettings }, onError));
  relayPool = createPool({ url: postgres.urlFor('pm_relay'), ...poolSettings }, onError);
  connection = new Redis(valkey.url, { maxRetriesPerRequest: null });
});

afterAll(async () => {
  connection.disconnect();
  await database.onApplicationShutdown();
  await relayPool.end();
  await valkey.stop();
  await postgres.stop();
});

describe('the consumer wrapper against real PostgreSQL', () => {
  it('binds the tenant from the verified envelope, writes the inbox row and runs the handler once', async () => {
    const seen: { tenant: string | null; correlation: string | undefined }[] = [];
    const consumer = consumerWith(async ({ tx, event }) => {
      const result = await tx.execute<{ tenant: string | null }>(
        sql`select current_setting('app.tenant_id', true) as tenant`,
      );
      seen.push({
        tenant: result.rows[0]?.tenant ?? null,
        correlation: event.envelope.correlationId,
      });
    });
    const envelope = await envelopeFor(consumer);

    expect(await runConsumerDelivery(runtime(), consumer, envelope)).toBe('applied');

    expect(seen).toEqual([{ tenant: TENANT_A, correlation: 'req-consumer' }]);
    expect(await inboxRows(envelope.eventId)).toEqual([
      { consumer: consumer.name, tenant_id: TENANT_A, outcome: 'applied' },
    ]);
  });

  it('drops a duplicate delivery, and exactly one of five concurrent deliveries runs the handler', async () => {
    let calls = 0;
    const consumer = consumerWith(async () => {
      calls += 1;
      await Promise.resolve();
    });
    const envelope = await envelopeFor(consumer);

    const outcomes = await Promise.all(
      Array.from({ length: 5 }, () => runConsumerDelivery(runtime(), consumer, envelope)),
    );

    expect(outcomes.filter((outcome) => outcome === 'applied')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome === 'duplicate')).toHaveLength(4);
    expect(calls).toBe(1);
    expect(await inboxRows(envelope.eventId)).toHaveLength(1);
  });

  it('keeps one inbox row per consumer for the same event', async () => {
    const first = consumerWith(() => Promise.resolve(), 'alpha.first');
    const second = consumerWith(() => Promise.resolve(), 'alpha.second');
    const eventId = crypto.randomUUID();
    await runConsumerDelivery(runtime(), first, await envelopeFor(first, { eventId }));
    await runConsumerDelivery(runtime(), second, await envelopeFor(second, { eventId }));
    expect((await inboxRows(eventId)).map((row) => row.consumer).sort()).toEqual([
      'alpha.first',
      'alpha.second',
    ]);
  });

  it('rolls back the inbox row and the handler changes when the handler throws, so a retry starts clean', async () => {
    let attempt = 0;
    const consumer = consumerWith(async ({ tx }) => {
      attempt += 1;
      await tx.insert(projects).values({ tenantId: TENANT_A, name: `Handled ${String(attempt)}` });
      if (attempt === 1) {
        throw new Error('transient');
      }
    });
    const envelope = await envelopeFor(consumer);

    const failure = await failureMessage(runConsumerDelivery(runtime(), consumer, envelope));
    expect(failure.message).toBe('HANDLER_RETRYABLE');
    expect(await inboxRows(envelope.eventId)).toHaveLength(0);
    const first = await postgres.adminPool.query("select 1 from projects where name = 'Handled 1'");
    expect(first.rowCount).toBe(0);

    expect(await runConsumerDelivery(runtime(), consumer, envelope)).toBe('applied');
    expect(await inboxRows(envelope.eventId)).toHaveLength(1);
    const second = await postgres.adminPool.query(
      "select 1 from projects where name = 'Handled 2'",
    );
    expect(second.rowCount).toBe(1);
  });

  it('gives a handler no way to write into another tenant', async () => {
    const consumer = consumerWith(async ({ tx }) => {
      await tx.insert(projects).values({ tenantId: TENANT_B, name: 'Smuggled' });
    });
    const envelope = await envelopeFor(consumer);
    const failure = await failureMessage(runConsumerDelivery(runtime(), consumer, envelope));
    expect(failure.message).toBe('HANDLER_RETRYABLE');
    const smuggled = await postgres.adminPool.query(
      "select 1 from projects where name = 'Smuggled'",
    );
    expect(smuggled.rowCount).toBe(0);
    expect(await inboxRows(envelope.eventId)).toHaveLength(0);
  });

  it('acknowledges and counts an event whose tenant no longer exists, without running the handler', async () => {
    let calls = 0;
    const consumer = consumerWith(() => {
      calls += 1;
      return Promise.resolve();
    });
    const envelope = await envelopeFor(consumer, { tenantId: GONE_TENANT });
    expect(await runConsumerDelivery(runtime(), consumer, envelope)).toBe('tenant_gone');
    expect(calls).toBe(0);
    expect(logLines.some((line) => line.includes('TENANT_GONE'))).toBe(true);
  });

  it('emits follow-up events in the same transaction with causation and correlation set', async () => {
    const consumer = consumerWith(async ({ emit }) => {
      await emit(workflowClosedV1, {
        aggregateId: crypto.randomUUID(),
        aggregateVersion: 1,
        payload: validPayload(),
        actor: { type: 'system' },
      });
    });
    const envelope = await envelopeFor(consumer, { correlationId: 'req-chain' });

    await runConsumerDelivery(runtime(), consumer, envelope);

    const { rows } = await postgres.adminPool.query<{
      causation_id: string;
      correlation_id: string;
      tenant_id: string;
    }>('select causation_id, correlation_id, tenant_id from outbox_event where causation_id = $1', [
      envelope.eventId,
    ]);
    expect(rows).toEqual([
      { causation_id: envelope.eventId, correlation_id: 'req-chain', tenant_id: TENANT_A },
    ]);
  });

  it('drops the follow-up event when the handler fails after emitting', async () => {
    const consumer = consumerWith(async ({ emit }) => {
      await emit(workflowClosedV1, {
        aggregateId: crypto.randomUUID(),
        aggregateVersion: 1,
        payload: validPayload(),
        actor: { type: 'system' },
      });
      throw new Error('after emit');
    });
    const envelope = await envelopeFor(consumer);
    await failureMessage(runConsumerDelivery(runtime(), consumer, envelope));
    const { rowCount } = await postgres.adminPool.query(
      'select 1 from outbox_event where causation_id = $1',
      [envelope.eventId],
    );
    expect(rowCount).toBe(0);
  });
});

describe('what a failed job may contain (ET-17, canary)', () => {
  const queueName = queueNameFor('alpha.canary');

  it('delivers through the real relay and BullMQ, and stores no handler detail in Valkey', async () => {
    const consumer = consumerWith(() => {
      throw new Error(CANARY, { cause: new Error(`${CANARY} cause`) });
    }, 'alpha.canary');
    const registry = createConsumerRegistry([consumer]);
    const transport = new BullmqEventTransport(connection);
    const relay = new EventRelay({
      settings: {
        batchSize: 10,
        leaseSeconds: 30,
        pollIntervalMs: 50,
        publishTimeoutMs: 2_000,
        maxClaims: 3,
        queueWaitingLimit: 10_000,
        valkeyPolicyCheckIntervalMs: 60_000,
      },
      store: new PgRelayStore(relayPool),
      publisher: transport,
      inspector: transport,
      signingKeys: keys,
      subscriptions: registry.subscriptions,
      clock: systemClock,
      logger,
    });
    const outboxId = await runWithRequestContext({ requestId: 'req-canary' }, () =>
      database.withTenant(TENANT_A, (tx) =>
        new Outbox().emit(tx, workflowClosedV1, {
          aggregateId: crypto.randomUUID(),
          aggregateVersion: 1,
          payload: validPayload(),
          actor: { type: 'system' },
        }),
      ),
    );
    await relay.tick();

    const failed = new Promise<{
      failedReason: string;
      stacktrace: string[];
      returnvalue: unknown;
    }>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('the job did not fail in time'));
      }, 20_000);
      const worker = new Worker(
        queueName,
        async (job) => {
          await runConsumerDelivery(runtime(), consumer, job.data);
        },
        {
          connection: new Redis(valkey.url, { maxRetriesPerRequest: null }),
          settings: { backoffStrategy: () => -1 },
        },
      );
      worker.on('failed', (job, error) => {
        clearTimeout(timer);
        void worker.close().then(() => {
          resolve({
            failedReason: job?.failedReason ?? error.message,
            stacktrace: job?.stacktrace ?? [],
            returnvalue: job?.returnvalue,
          });
        });
      });
    });
    const result = await failed;

    expect(result.failedReason).toBe('HANDLER_RETRYABLE');
    expect(result.stacktrace.join('\n')).not.toContain(CANARY);
    expect(result.returnvalue === undefined || result.returnvalue === null).toBe(true);

    const raw = new Queue(queueName, { connection });
    const hash = await connection.hgetall(`bull:${queueName}:${outboxId}`);
    await raw.close();
    expect(Object.values(hash).join('\n')).not.toContain(CANARY);
    const everyKey = await connection.keys(`bull:${queueName}:*`);
    const dumps = await Promise.all(
      everyKey.map(async (key) => {
        const type = await connection.type(key);
        return type === 'hash' ? JSON.stringify(await connection.hgetall(key)) : key;
      }),
    );
    expect(dumps.join('\n')).not.toContain(CANARY);
    expect(logLines.some((line) => line.includes('HANDLER_RETRYABLE'))).toBe(true);
    expect(logLines.join('\n')).not.toContain(CANARY);
    await transport.close();
  });
});
