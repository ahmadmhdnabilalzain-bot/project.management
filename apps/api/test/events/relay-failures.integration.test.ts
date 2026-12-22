import { workflowClosedV1, type EventEnvelope } from '@pm/contracts';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runWithRequestContext } from '../../src/platform/context/request-context.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import {
  BullmqEventTransport,
  type EventPublisher,
} from '../../src/platform/events/relay/publisher.js';
import { PgRelayStore } from '../../src/platform/events/relay/relay-store.js';
import { EventRelay } from '../../src/platform/events/relay/relay.js';
import { createSubscriptionLookup, queueNameFor } from '../../src/platform/events/subscriptions.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import {
  type EventsFixture,
  RELAY_SETTINGS,
  TENANT_A,
  recordingLogger,
  startEventsFixture,
  validPayload,
} from './support.js';

const CONSUMER = 'alpha';
let fixture: EventsFixture;
let transport: BullmqEventTransport;
let queue: Queue;
const keys = new InMemoryEventKeys();
let version = 0;

const emitTwo = (): Promise<string[]> =>
  runWithRequestContext({ requestId: 'req-failures' }, () =>
    fixture.database.withTenant(TENANT_A, async (tx) => {
      const ids: string[] = [];
      for (const _slot of [1, 2]) {
        version += 1;
        ids.push(
          await new Outbox().emit(tx, workflowClosedV1, {
            aggregateId: crypto.randomUUID(),
            aggregateVersion: version,
            payload: validPayload(),
            actor: { type: 'system' },
          }),
        );
      }
      return ids;
    }),
  );

/** Fails every publish of one event with `error`; everything else goes to real BullMQ. */
const failingFor = (eventId: string, error: () => Error): EventPublisher => ({
  publish: async (consumer: string, envelope: EventEnvelope) => {
    if (envelope.eventId === eventId) {
      throw error();
    }
    await transport.publish(consumer, envelope);
  },
});

const relayWith = (publisher: EventPublisher): EventRelay =>
  new EventRelay({
    settings: RELAY_SETTINGS,
    store: new PgRelayStore(fixture.relayPool),
    publisher,
    inspector: transport,
    signingKeys: keys,
    subscriptions: createSubscriptionLookup([
      { name: CONSUMER, subscribes: ['workflow.closed.v1'] },
    ]),
    clock: systemClock,
    logger: recordingLogger(),
    relayId: 'relay-failures',
  });

const expireLeases = (): Promise<unknown> =>
  fixture.postgres.adminPool.query(
    "update outbox_event set claim_expires_at = now() - interval '1 second' where claim_expires_at is not null",
  );

const stateOf = async (id: string) =>
  (
    await fixture.postgres.adminPool.query<{
      claim_count: number;
      published_at: Date | null;
      quarantined_at: Date | null;
    }>('select claim_count, published_at, quarantined_at from outbox_event where id = $1', [id])
  ).rows[0];

async function repeat(count: number, run: () => Promise<unknown>): Promise<void> {
  await Array.from({ length: count }).reduce<Promise<void>>(async (previous) => {
    await previous;
    await run();
  }, Promise.resolve());
}

beforeAll(async () => {
  keys.rotateTo('k1');
  fixture = await startEventsFixture();
  transport = new BullmqEventTransport(fixture.connection, { warn: () => undefined });
  queue = new Queue(queueNameFor(CONSUMER), { connection: fixture.connection });
});

afterAll(async () => {
  await queue.close();
  await transport.close();
  await fixture.stop();
});

describe('a permanent publish failure against real PostgreSQL and BullMQ', () => {
  it('quarantines the failing row and publishes the row behind it', async () => {
    const [poison, healthy] = await emitTwo();
    const relay = relayWith(
      failingFor(poison ?? '', () => new TypeError('Do not know how to serialize a BigInt')),
    );

    await repeat(RELAY_SETTINGS.maxClaims, async () => {
      await relay.tick();
      await expireLeases();
    });
    await relay.tick();

    expect(await stateOf(poison ?? '')).toMatchObject({
      claim_count: RELAY_SETTINGS.maxClaims,
      published_at: null,
    });
    expect((await stateOf(poison ?? ''))?.quarantined_at).not.toBeNull();
    expect((await stateOf(healthy ?? ''))?.published_at).not.toBeNull();
    const jobs = await queue.getJobs(['waiting'], 0, 100);
    expect(jobs.map((job) => job.id)).toContain(healthy);
    expect(jobs.map((job) => job.id)).not.toContain(poison);
  });
});

describe('a transient publish failure against real PostgreSQL and BullMQ', () => {
  it('refunds every attempt, quarantines nothing, and publishes both rows once Valkey is back', async () => {
    const [first, second] = await emitTwo();
    let down = true;
    const refused = () =>
      Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    const relay = relayWith({
      publish: async (consumer, envelope) => {
        if (down) {
          throw refused();
        }
        await transport.publish(consumer, envelope);
      },
    });

    await repeat(RELAY_SETTINGS.maxClaims * 3, () => relay.tick());
    expect(await stateOf(first ?? '')).toMatchObject({ claim_count: 0, quarantined_at: null });
    expect(await stateOf(second ?? '')).toMatchObject({ claim_count: 0, quarantined_at: null });

    down = false;
    await relay.tick();
    expect((await stateOf(first ?? ''))?.published_at).not.toBeNull();
    expect((await stateOf(second ?? ''))?.published_at).not.toBeNull();
  });
});
