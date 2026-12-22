import { workflowClosedV1 } from '@pm/contracts';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runWithRequestContext } from '../../src/platform/context/request-context.js';
import { systemClock } from '../../src/platform/events/clock.js';
import {
  createConsumerRegistry,
  defineConsumer,
} from '../../src/platform/events/consumers/define-consumer.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventMetrics } from '../../src/platform/events/observability/ports.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { BullmqEventTransport } from '../../src/platform/events/relay/publisher.js';
import { PgRelayStore } from '../../src/platform/events/relay/relay-store.js';
import { EventRelay } from '../../src/platform/events/relay/relay.js';
import { queueNameFor } from '../../src/platform/events/subscriptions.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import {
  type EventsFixture,
  RELAY_SETTINGS,
  TENANT_A,
  recordingLogger,
  startEventsFixture,
  validPayload,
} from './support.js';

const CANARY = 'CANARY-8f3a-handler-saw-this';
const keys = new InMemoryEventKeys();
const logger = recordingLogger();
const logLines = logger.lines;
let fixture: EventsFixture;

beforeAll(async () => {
  keys.rotateTo('k1');
  fixture = await startEventsFixture();
});

afterAll(async () => {
  await fixture.stop();
});

describe('what a failed job may contain (ET-17, canary)', () => {
  const queueName = queueNameFor('alpha.canary');

  it('delivers through the real relay and BullMQ, and stores no handler detail in Valkey', async () => {
    const consumer = defineConsumer({
      name: 'alpha.canary',
      module: 'workflow',
      subscribes: ['workflow.closed.v1'],
      ordering: 'none',
      runAs: { systemCapability: 'test.apply' },
      handler: () => {
        throw new Error(CANARY, { cause: new Error(`${CANARY} cause`) });
      },
    });
    const registry = createConsumerRegistry([consumer]);
    const transport = new BullmqEventTransport(fixture.connection, { warn: () => undefined });
    const relay = new EventRelay({
      settings: RELAY_SETTINGS,
      store: new PgRelayStore(fixture.relayPool),
      publisher: transport,
      inspector: transport,
      signingKeys: keys,
      subscriptions: registry.subscriptions,
      clock: systemClock,
      logger,
    });
    const outboxId = await runWithRequestContext({ requestId: 'req-canary' }, () =>
      fixture.database.withTenant(TENANT_A, (tx) =>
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
          await runConsumerDelivery(
            {
              database: fixture.database,
              keys: keys.verifyOnly(),
              clock: systemClock,
              logger,
              metrics: new InMemoryEventMetrics(),
            },
            consumer,
            job.data,
          );
        },
        {
          connection: new Redis(fixture.valkey.url, { maxRetriesPerRequest: null }),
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

    const hash = await fixture.connection.hgetall(`bull:${queueName}:${outboxId}`);
    expect(Object.values(hash).join('\n')).not.toContain(CANARY);
    const everyKey = await fixture.connection.keys(`bull:${queueName}:*`);
    const dumps = await Promise.all(
      everyKey.map(async (key) => {
        const type = await fixture.connection.type(key);
        return type === 'hash' ? JSON.stringify(await fixture.connection.hgetall(key)) : key;
      }),
    );
    expect(dumps.join('\n')).not.toContain(CANARY);
    expect(logLines.some((line) => line.includes('HANDLER_RETRYABLE'))).toBe(true);
    expect(logLines.join('\n')).not.toContain(CANARY);
    await transport.close();
  });
});
