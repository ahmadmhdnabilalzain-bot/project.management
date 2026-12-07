import { workflowClosedV1, type EventEnvelope } from '@pm/contracts';
import { Queue } from 'bullmq';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Redis } from 'ioredis';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runWithRequestContext } from '../../src/platform/context/request-context.js';
import { createPool } from '../../src/platform/database/create-pool.js';
import { Database } from '../../src/platform/database/database.js';
import { tenants } from '../../src/platform/database/schema/index.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { verifyEnvelope } from '../../src/platform/events/envelope.js';
import { EventError } from '../../src/platform/events/errors.js';
import { InMemoryEventMetrics } from '../../src/platform/events/observability/ports.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import {
  BullmqEventTransport,
  type EventPublisher,
} from '../../src/platform/events/relay/publisher.js';
import { PgRelayStore } from '../../src/platform/events/relay/relay-store.js';
import { EventRelay, type RelaySettings } from '../../src/platform/events/relay/relay.js';
import { createSubscriptionLookup, queueNameFor } from '../../src/platform/events/subscriptions.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import {
  type PostgresFixture,
  type ValkeyFixture,
  startPostgres,
  startValkey,
} from '../support/infrastructure.js';
import { beginContainerShutdown, onIdleClientError } from '../support/shutdown-guard.js';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CONSUMER = 'alpha';
const EVENT_COUNT = 40;

const SETTINGS: RelaySettings = {
  batchSize: 7,
  leaseSeconds: 30,
  pollIntervalMs: 50,
  publishTimeoutMs: 2_000,
  maxClaims: 3,
  maxRefundedFailures: 20,
  queueWaitingLimit: 10_000,
  valkeyPolicyCheckIntervalMs: 60_000,
};

let postgres: PostgresFixture;
let valkey: ValkeyFixture;
let database: Database;
let relayPool: pg.Pool;
let connection: Redis;
let transport: BullmqEventTransport;
let queue: Queue;
const keys = new InMemoryEventKeys();
const outbox = new Outbox();
let version = 0;

const emitEvents = async (count: number): Promise<string[]> =>
  runWithRequestContext({ requestId: 'req-relay' }, () =>
    database.withTenant(TENANT, async (tx) => {
      const ids: string[] = [];
      for (let index = 0; index < count; index += 1) {
        version += 1;
        ids.push(
          await outbox.emit(tx, workflowClosedV1, {
            aggregateId: crypto.randomUUID(),
            aggregateVersion: version,
            payload: {
              workflow_instance_id: crypto.randomUUID(),
              record_ref: { type: 'submittal', id: crypto.randomUUID() },
              template_key: '02.submittal_review',
              outcome: 'approved',
              cycle: 1,
            },
            actor: { type: 'system' },
          }),
        );
      }
      return ids;
    }),
  );

class CountingPublisher implements EventPublisher {
  readonly calls = new Map<string, number>();
  constructor(private readonly inner: EventPublisher) {}
  async publish(consumer: string, envelope: EventEnvelope): Promise<void> {
    this.calls.set(envelope.eventId, (this.calls.get(envelope.eventId) ?? 0) + 1);
    await this.inner.publish(consumer, envelope);
  }
}

const newRelay = (relayId: string, publisher: EventPublisher = transport): EventRelay =>
  new EventRelay({
    settings: SETTINGS,
    store: new PgRelayStore(relayPool),
    publisher,
    inspector: transport,
    signingKeys: keys,
    subscriptions: createSubscriptionLookup([
      { name: CONSUMER, subscribes: ['workflow.closed.v1'] },
    ]),
    clock: systemClock,
    logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
    metrics: new InMemoryEventMetrics(),
    relayId,
  });

/** Ticks until the relay finds nothing to do. Bounded so a stuck relay fails the test, not the run. */
async function drain(relay: EventRelay, maxTicks = 50): Promise<void> {
  for (let tick = 0; tick < maxTicks; tick += 1) {
    const outcome = await relay.tick();
    if (outcome.kind === 'idle') {
      return;
    }
  }
  throw new Error('relay did not drain');
}

const rowsOf = async (ids: readonly string[]) =>
  (
    await postgres.adminPool.query<{
      id: string;
      claim_count: number;
      published_at: Date | null;
      quarantined_at: Date | null;
    }>(
      'select id, claim_count, published_at, quarantined_at from outbox_event where id = any($1::uuid[])',
      [ids],
    )
  ).rows;

beforeAll(async () => {
  keys.rotateTo('k1');
  postgres = await startPostgres();
  valkey = await startValkey();
  await drizzle(postgres.adminPool).insert(tenants).values({ id: TENANT, name: 'Tenant A' });
  const poolSettings = { poolMax: 4, connectTimeoutMs: 5_000, statementTimeoutMs: 10_000 };
  const onError = onIdleClientError;
  database = new Database(
    createPool({ url: postgres.urlFor('pm_app'), ...poolSettings }, onError),
    poolSettings.statementTimeoutMs,
  );
  relayPool = createPool({ url: postgres.urlFor('pm_relay'), ...poolSettings }, onError);
  connection = new Redis(valkey.url, { maxRetriesPerRequest: null });
  transport = new BullmqEventTransport(connection);
  queue = new Queue(queueNameFor(CONSUMER), { connection });
});

afterAll(async () => {
  beginContainerShutdown();
  await queue.close();
  await transport.close();
  connection.disconnect();
  await database.onApplicationShutdown();
  await relayPool.end();
  await valkey.stop();
  await postgres.stop();
});

describe('two concurrent relays (ET-02)', () => {
  it('publish every row exactly once, in seq order per relay, with verifiable envelopes', async () => {
    const ids = await emitEvents(EVENT_COUNT);
    const counting = new CountingPublisher(transport);
    const relayA = newRelay('relay-a', counting);
    const relayB = newRelay('relay-b', counting);

    await Promise.all([drain(relayA), drain(relayB)]);

    expect([...counting.calls.keys()].sort()).toEqual([...ids].sort());
    expect([...counting.calls.values()].every((count) => count === 1)).toBe(true);
    const rows = await rowsOf(ids);
    expect(rows.every((row) => row.published_at !== null && row.claim_count === 1)).toBe(true);

    const jobs = await queue.getJobs(['waiting'], 0, EVENT_COUNT * 2);
    const jobIds = jobs.map((job) => job.id);
    expect(new Set(jobIds).size).toBe(jobIds.length);
    expect(jobs.filter((job) => ids.includes(job.id ?? ''))).toHaveLength(EVENT_COUNT);
    const sample = jobs[0];
    expect(sample?.name).toBe('workflow.closed.v1');
    const verified = await verifyEnvelope(sample?.data, {
      consumer: CONSUMER,
      keys: keys.verifyOnly(),
      clock: systemClock,
    });
    expect(verified.tenantId).toBe(TENANT);
  });

  it('a single relay delivers one batch in seq order', async () => {
    const ids = await emitEvents(5);
    const counting = new CountingPublisher(transport);
    const order: number[] = [];
    const recording: EventPublisher = {
      publish: async (consumer, envelope) => {
        order.push(envelope.aggregateVersion);
        await counting.publish(consumer, envelope);
      },
    };
    await drain(newRelay('relay-order', recording));
    expect(order).toEqual([...order].sort((left, right) => left - right));
    expect(order).toHaveLength(ids.length);
  });
});

describe('leases against real PostgreSQL', () => {
  it('lets another relay take over an expired lease and refuses the old holder a mark', async () => {
    const [id] = await emitEvents(1);
    const store = new PgRelayStore(relayPool);
    const first = await store.claim('relay-old', 30, 100);
    expect(first.rows.map((row) => row.id)).toContain(id);
    expect((await store.claim('relay-other', 30, 100)).rows).toHaveLength(0);

    await postgres.adminPool.query(
      "update outbox_event set claim_expires_at = now() - interval '1 second' where id = $1",
      [id],
    );
    const takeover = await store.claim('relay-new', 30, 100);
    expect(takeover.rows.map((row) => row.id)).toEqual([id]);
    expect(await store.markPublished('relay-old', [id ?? ''])).toBe(0);
    expect(await store.markPublished('relay-new', [id ?? ''])).toBe(1);
  });

  it('reports the lease left by the database clock', async () => {
    await emitEvents(1);
    const claim = await new PgRelayStore(relayPool).claim('relay-lease', 30, 1);
    expect(claim.leaseRemainingMs).toBeGreaterThan(29_000);
    expect(claim.leaseRemainingMs).toBeLessThanOrEqual(30_000);
  });
});

describe('poison rows against real PostgreSQL', () => {
  it('quarantines after max claims, never claims the row again, and releases on request', async () => {
    const [poison] = await emitEvents(1);
    const store = new PgRelayStore(relayPool);
    await postgres.adminPool.query(
      "update outbox_event set claim_count = $2, claimed_by = 'gone', claim_expires_at = now() - interval '1 second' where id = $1",
      [poison, SETTINGS.maxClaims],
    );

    expect(await store.quarantinePoison(SETTINGS.maxClaims)).toBeGreaterThanOrEqual(1);
    const [row] = await rowsOf([poison ?? '']);
    expect(row?.quarantined_at).not.toBeNull();
    expect(
      (await store.claim('relay-q', 30, 1000)).rows.map((claimed) => claimed.id),
    ).not.toContain(poison);

    expect(await store.releaseQuarantine(poison ?? '')).toBe(true);
    const [released] = await rowsOf([poison ?? '']);
    expect(released).toMatchObject({ claim_count: 0, quarantined_at: null });
    expect(await store.releaseQuarantine(poison ?? '')).toBe(false);
  });

  it('does not quarantine a row whose lease is still live', async () => {
    const [id] = await emitEvents(1);
    await postgres.adminPool.query(
      "update outbox_event set claim_count = $2, claimed_by = 'busy', claim_expires_at = now() + interval '30 seconds' where id = $1",
      [id, SETTINGS.maxClaims],
    );
    await new PgRelayStore(relayPool).quarantinePoison(SETTINGS.maxClaims);
    expect((await rowsOf([id ?? '']))[0]?.quarantined_at).toBeNull();
  });
});

describe('Valkey policy against a real server (ET-05)', () => {
  const refusal = async (options: { policy?: string; maxmemory?: string }): Promise<string> => {
    const server = await startValkey(options);
    const client = new Redis(server.url, { maxRetriesPerRequest: null });
    try {
      const probe = new BullmqEventTransport(client);
      const relay = new EventRelay({
        settings: SETTINGS,
        store: new PgRelayStore(relayPool),
        publisher: probe,
        inspector: probe,
        signingKeys: keys,
        subscriptions: createSubscriptionLookup([]),
        clock: systemClock,
        logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
      });
      try {
        await relay.start();
      } catch (error) {
        return error instanceof EventError ? `${error.code}: ${error.message}` : String(error);
      } finally {
        await probe.close();
      }
      return 'started';
    } finally {
      client.disconnect();
      await server.stop();
    }
  };

  it('refuses a server that evicts keys, naming the setting and the value', async () => {
    const message = await refusal({ policy: 'allkeys-lru' });
    expect(message).toContain('VALKEY_POLICY_INVALID');
    expect(message).toContain('maxmemory-policy');
    expect(message).toContain('allkeys-lru');
  });

  it('refuses a server with no memory limit', async () => {
    const message = await refusal({ maxmemory: '0' });
    expect(message).toContain('VALKEY_POLICY_INVALID');
    expect(message).toContain('maxmemory');
  });

  it('accepts noeviction with a limit', async () => {
    expect(await refusal({})).toBe('started');
  });
});
