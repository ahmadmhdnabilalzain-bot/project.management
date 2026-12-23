/**
 * The operator command `processes/dead-letters.ts` against real PostgreSQL and Valkey: what was
 * dead-lettered or quarantined comes back, is applied exactly once, and only with `--execute`.
 */
import { workflowClosedV1 } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadOperatorConfig } from '../../src/config/process-config.js';
import { runWithRequestContext } from '../../src/platform/context/request-context.js';
import type { ConsumerDefinition } from '../../src/platform/events/consumers/define-consumer.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { PgRelayStore } from '../../src/platform/events/relay/relay-store.js';
import { EventRelay } from '../../src/platform/events/relay/relay.js';
import { createSubscriptionLookup } from '../../src/platform/events/subscriptions.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { findCopyRequest } from '../../src/processes/copy-restart.js';
import {
  DeadLetterUsageError,
  parseDeadLetterArguments,
} from '../../src/processes/dead-letters-arguments.js';
import { runDeadLetterCommand } from '../../src/processes/dead-letters-process.js';
import { exampleConsumer } from './example-consumer.js';
import { RuntimeHarness } from './runtime-harness.js';
import { RELAY_SETTINGS, signedEnvelopeFor, TENANT_A, validPayload, waitFor } from './support.js';

const h = new RuntimeHarness();
/** While set, every handler refuses. */
let broken = true;
let applied = 0;

const consumerNamed = (name: string): ConsumerDefinition =>
  exampleConsumer(name, {
    maxAttempts: 2,
    handler: async ({ tx }) => {
      await tx.execute(sql`select 1`);
      if (broken) {
        throw new Error('storage is down');
      }
      applied += 1;
    },
  });

const replayed = consumerNamed('runtime.operator-replay');
const discarded = consumerNamed('runtime.operator-discard');
const released = consumerNamed('runtime.operator-release');
const consumers = [replayed, discarded, released];

beforeAll(async () => {
  await h.start();
});

afterAll(async () => {
  await h.stop();
});

beforeEach(() => {
  broken = true;
  applied = 0;
});

const run = (...argv: string[]) =>
  runDeadLetterCommand(
    () => consumers,
    loadOperatorConfig({
      NODE_ENV: 'test',
      DEPLOYMENT_PROFILE: 'local',
      TELEMETRY_MODE: 'off',
      VALKEY_URL: h.fixture.valkey.url,
      EVENTS_RELAY_DATABASE_URL: h.fixture.postgres.urlFor('pm_relay'),
      DATABASE_URL: h.fixture.postgres.urlFor('pm_app'),
    }),
    parseDeadLetterArguments(argv),
    h.logger,
  );

const settle = () => new Promise((resolve) => setTimeout(resolve, 500));

/** Publishes one event and waits until its delivery is in the failed set. */
async function deadLetter(consumer: ConsumerDefinition): Promise<string> {
  const envelope = await signedEnvelopeFor(consumer.name, h.keys);
  await h.transport.publish(consumer.name, envelope);
  await h.failedEntry(consumer, envelope.eventId);
  return envelope.eventId;
}

describe('dead letters', () => {
  it('lists, replays only with --execute, and applies the event exactly once', async () => {
    await h.startWorkers(replayed);
    const eventId = await deadLetter(replayed);
    broken = false;

    await expect(run('list')).resolves.toMatchObject({
      consumers: expect.arrayContaining([{ consumer: replayed.name, failed: 1 }]) as unknown,
    });
    await expect(run('list', '--consumer', replayed.name)).resolves.toMatchObject({
      entries: [{ eventId, reasonCode: 'HANDLER_RETRYABLE' }],
    });

    const replay = ['replay', '--consumer', replayed.name, '--all'];
    await expect(run(...replay)).resolves.toMatchObject({ executed: false, requeued: [eventId] });
    await settle();
    expect(applied).toBe(0);

    await expect(run(...replay, '--execute')).resolves.toMatchObject({
      executed: true,
      requeued: [eventId],
    });
    await waitFor('the replayed event', () => Promise.resolve(applied === 1 || undefined));
    await expect(run(...replay, '--execute')).resolves.toMatchObject({ requeued: [] });
    await settle();
    expect(applied).toBe(1);
    await expect(h.inboxCount(replayed.name)).resolves.toBe(1);
  });

  it('discards only with --execute, and logs the reason but never the payload', async () => {
    await h.startWorkers(discarded);
    const eventId = await deadLetter(discarded);
    const discard = ['discard', '--consumer', discarded.name, '--event', eventId];
    const reason = ['--reason', 'fixed by hand'];

    await expect(run(...discard, ...reason)).resolves.toMatchObject({ executed: false });
    await expect(run('list', '--consumer', discarded.name)).resolves.toMatchObject({
      entries: [{ eventId }],
    });
    await run(...discard, ...reason, '--execute');

    await expect(run('list', '--consumer', discarded.name)).resolves.toMatchObject({ entries: [] });
    expect(h.logger.lines.some((line) => line.includes('fixed by hand'))).toBe(true);
    expect(h.logger.lines.some((line) => line.includes('template_key'))).toBe(false);
  });
});

describe('quarantine', () => {
  const relayTick = async (): Promise<void> => {
    await new EventRelay({
      settings: RELAY_SETTINGS,
      store: new PgRelayStore(h.fixture.relayPool),
      publisher: h.transport,
      inspector: h.transport,
      signingKeys: h.keys,
      subscriptions: createSubscriptionLookup([released]),
      clock: systemClock,
      logger: h.logger,
    }).tick();
  };

  it('lists, releases only with --execute, and the event is applied exactly once', async () => {
    broken = false;
    await h.startWorkers(released);
    const eventId = await runWithRequestContext({ requestId: 'req-q', tenantId: TENANT_A }, () =>
      h.fixture.database.withTenant(TENANT_A, (tx) =>
        new Outbox().emit(tx, workflowClosedV1, {
          aggregateId: crypto.randomUUID(),
          aggregateVersion: 1,
          payload: validPayload(),
          actor: { type: 'system' },
        }),
      ),
    );
    await h.fixture.postgres.adminPool.query(
      'update outbox_event set quarantined_at = now(), claim_count = 10 where id = $1',
      [eventId],
    );

    await expect(run('quarantine-list')).resolves.toMatchObject({
      rows: [{ eventId, eventType: 'workflow.closed.v1', tenantId: TENANT_A, claimCount: 10 }],
    });
    const release = ['quarantine-release', '--event', eventId];
    await expect(run(...release)).resolves.toMatchObject({ executed: false, released: false });
    await relayTick();
    await settle();
    expect(applied).toBe(0);

    await expect(run(...release, '--execute')).resolves.toMatchObject({ released: true });
    await relayTick();
    await waitFor('the released event', () => Promise.resolve(applied === 1 || undefined));
    await expect(run(...release, '--execute')).resolves.toMatchObject({ released: false });
    await relayTick();
    await settle();
    expect(applied).toBe(1);
  });
});

describe('the lookup of a canonical copy request', () => {
  it('may be run by the relay login', async () => {
    await expect(
      findCopyRequest(h.fixture.relayPool, crypto.randomUUID()),
    ).resolves.toBeUndefined();
  });
});

describe('arguments', () => {
  it.each([
    ['no action', []],
    ['an unknown action', ['purge']],
    ['a replay with no consumer', ['replay', '--all']],
    ['a replay of nothing in particular', ['replay', '--consumer', 'a.b']],
    ['a replay of one and of all', ['replay', '--consumer', 'a.b', '--all', '--event', TENANT_A]],
    ['a discard with no reason', ['discard', '--consumer', 'a.b', '--event', TENANT_A]],
    ['a blank reason', ['discard', '--consumer', 'a.b', '--event', TENANT_A, '--reason', ' ']],
    ['an event that is no id', ['quarantine-release', '--event', 'everything']],
    ['a flag of another action', ['list', '--execute']],
    ['a limit of zero', ['list', '--limit', '0']],
  ])('refuses %s', (_label, argv) => {
    expect(() => parseDeadLetterArguments(argv)).toThrow(DeadLetterUsageError);
  });
});
