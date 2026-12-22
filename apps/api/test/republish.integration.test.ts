/** The republish command against real PostgreSQL (both logins, row-level security) and Valkey. */
import { generateKeyPairSync } from 'node:crypto';
import { workflowClosedV1 } from '@pm/contracts';
import { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadRepublishConfig } from '../src/config/republish-config.js';
import { runWithRequestContext } from '../src/platform/context/request-context.js';
import { tenants } from '../src/platform/database/schema/index.js';
import { InstallationRefusedError } from '../src/platform/installation/installation-guard.js';
import {
  type ConsumerDefinition,
  defineConsumer,
} from '../src/platform/events/consumers/define-consumer.js';
import { Outbox } from '../src/platform/events/outbox.js';
import { queueNameFor } from '../src/platform/events/subscriptions.js';
import { OutboxWindowReader } from '../src/platform/events/republish/outbox-window.js';
import {
  type RepublishDependencies,
  republishEvents,
  RepublishStalledError,
} from '../src/platform/events/republish/republish.js';
import {
  type RepublishArguments,
  runRepublishCommand,
} from '../src/processes/republish-process.js';
import { RuntimeHarness } from './events/runtime-harness.js';
import { TENANT_A, validPayload, waitFor } from './events/support.js';

const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const harness = new RuntimeHarness();
const handled: string[] = [];

const consumer = (name: string): ConsumerDefinition =>
  defineConsumer({
    name,
    module: 'workflow',
    subscribes: ['workflow.closed.v1'],
    ordering: 'none',
    runAs: { systemCapability: 'test.record' },
    concurrency: 2,
    handler: async ({ tx, event }) => {
      await tx.execute(sql`select 1`);
      handled.push(`${name} ${event.envelope.eventId}`);
    },
  });

/** Added by "a release"; `earlier` has handled these events already and must hear nothing. */
const added = consumer('test.added');
const earlier = consumer('test.earlier');
let outbox: OutboxWindowReader;
let since: Date;
let audited = 0;

beforeAll(async () => {
  await harness.start();
  await drizzle(harness.fixture.postgres.adminPool)
    .insert(tenants)
    .values({ id: TENANT_B, name: 'Tenant B' });
  outbox = new OutboxWindowReader(harness.fixture.relayPool);
});

afterAll(async () => {
  await harness.stop();
});

beforeEach(async () => {
  handled.length = 0;
  await harness.fixture.connection.flushall();
  await harness.fixture.postgres.adminPool.query('truncate outbox_event, inbox_event');
  // The audit log cannot be emptied, so each test looks at what it added.
  audited = (await rows('select 1 from audit_event')).length;
  since = new Date(Date.now() - 60_000);
});

const emit = (count: number, tenantId: string = TENANT_A): Promise<string[]> =>
  runWithRequestContext({ requestId: 'req-republish', tenantId }, () =>
    harness.fixture.database.withTenant(tenantId, async (tx) => {
      const events = new Outbox();
      const ids: string[] = [];
      for (let index = 0; index < count; index += 1) {
        ids.push(
          await events.emit(tx, workflowClosedV1, {
            aggregateId: crypto.randomUUID(),
            aggregateVersion: 1,
            payload: validPayload(),
            actor: { type: 'system' },
          }),
        );
      }
      return ids;
    }),
  );

const dependencies = (overrides: Partial<RepublishDependencies> = {}): RepublishDependencies => ({
  outbox,
  transport: harness.transport,
  signingKeys: harness.keys,
  database: harness.fixture.database,
  logger: harness.logger,
  queueWaitingLimit: 10_000,
  ...overrides,
});

const run = (execute: boolean, overrides: Partial<RepublishDependencies> = {}, from = since) =>
  republishEvents(dependencies(overrides), {
    consumer: added,
    since: from,
    execute: execute ? { reason: 'consumer-added' } : undefined,
  });

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
  (await harness.fixture.postgres.adminPool.query<Record<string, unknown>>(query)).rows;

const newAudit = async (columns = 'action'): Promise<Record<string, unknown>[]> =>
  (await rows(`select ${columns} from audit_event order by occurred_at, tenant_id`)).slice(audited);

const waiting = async (name: string): Promise<number> => {
  const queue = new Queue(queueNameFor(name), { connection: harness.fixture.connection });
  const counts = await queue.getJobCounts('wait', 'prioritized', 'delayed');
  await queue.close();
  return Object.values(counts).reduce((sum, value) => sum + value, 0);
};

describe('republish', () => {
  it('counts in a dry run and changes nothing', async () => {
    await emit(3);
    const before = await rows('select * from outbox_event order by seq');

    const report = await run(false);

    expect(report).toMatchObject({ executed: false, tenants: 1, eligible: 3, sent: 0 });
    await expect(harness.fixture.connection.keys('*')).resolves.toEqual([]);
    await expect(newAudit()).resolves.toEqual([]);
    await expect(rows('select * from outbox_event order by seq')).resolves.toEqual(before);
  });

  it('sends to the named consumer alone, and audits each tenant with the reason', async () => {
    await emit(2);
    await emit(1, TENANT_B);

    const report = await run(true);

    expect(report).toMatchObject({ executed: true, tenants: 2, eligible: 3, sent: 3 });
    await expect(waiting(added.name)).resolves.toBe(3);
    await expect(
      harness.fixture.connection.keys(`bull:${queueNameFor(earlier.name)}*`),
    ).resolves.toEqual([]);
    const audit = await newAudit('tenant_id, actor_type, actor_id, action');
    const action = 'events.republish.consumer_added.test.added';
    expect(audit).toEqual(
      [TENANT_A, TENANT_B].map((tenant) => ({
        tenant_id: tenant,
        actor_type: 'system',
        actor_id: null,
        action,
      })),
    );
    // The relay's columns are the relay's: a republish marks nothing.
    await expect(
      rows('select 1 from outbox_event where published_at is not null'),
    ).resolves.toEqual([]);
  });

  it('neither counts nor sends an event of a type the consumer does not subscribe to', async () => {
    const [other, subscribed] = await emit(2);
    await harness.fixture.postgres.adminPool.query(
      "update outbox_event set event_type = 'workflow.opened.v1' where id = $1",
      [other],
    );

    await expect(run(false)).resolves.toMatchObject({ eligible: 1, tooOld: 0, quarantined: 0 });
    await expect(run(true)).resolves.toMatchObject({ eligible: 1, sent: 1 });
    await expect(harness.transport.jobState(added.name, other ?? '')).resolves.toBe('unknown');
    await expect(harness.transport.jobState(added.name, subscribed ?? '')).resolves.toBe('waiting');
  });

  it('sends nothing outside the window, too old to be accepted, or quarantined', async () => {
    const [old, held, sent] = await emit(3);
    await harness.fixture.postgres.adminPool.query(
      "update outbox_event set occurred_at = now() - interval '34 days' where id = $1",
      [old],
    );
    await harness.fixture.postgres.adminPool.query(
      'update outbox_event set quarantined_at = now() where id = $1',
      [held],
    );

    await expect(run(true)).resolves.toMatchObject({
      eligible: 1,
      tooOld: 1,
      quarantined: 1,
      sent: 1,
    });
    await expect(harness.transport.jobState(added.name, sent ?? '')).resolves.toBe('waiting');
    await expect(run(true, {}, new Date(Date.now() + 60_000))).rejects.toThrow('before "until"');
    await expect(
      republishEvents(dependencies(), {
        consumer: added,
        since: new Date(Date.now() - 7_200_000),
        until: new Date(Date.now() - 3_600_000),
        execute: { reason: 'rollback' },
      }),
    ).resolves.toMatchObject({ eligible: 0, sent: 0 });
  });

  it('sends nothing created before --since', async () => {
    const [before, after] = await emit(2);
    await harness.fixture.postgres.adminPool.query(
      "update outbox_event set created_at = now() - interval '2 hours' where id = $1",
      [before],
    );

    await expect(run(true)).resolves.toMatchObject({ eligible: 1, sent: 1 });

    await expect(harness.transport.jobState(added.name, before ?? '')).resolves.toBe('unknown');
    await expect(harness.transport.jobState(added.name, after ?? '')).resolves.toBe('waiting');
  });

  it('refuses a Valkey that may evict jobs, and records nothing', async () => {
    await emit(1);
    const transport = {
      publish: harness.transport.publish.bind(harness.transport),
      jobState: harness.transport.jobState.bind(harness.transport),
      waitingJobs: (names: readonly string[]) => harness.transport.waitingJobs(names),
      memoryReport: async () => ({
        ...(await harness.transport.memoryReport()),
        maxmemoryPolicy: 'allkeys-lru',
      }),
    };

    await expect(run(true, { transport })).rejects.toThrow('noeviction');

    await expect(newAudit()).resolves.toEqual([]);
    await expect(waiting(added.name)).resolves.toBe(0);
  });

  it('gives up on a publish that Valkey never answers', async () => {
    await emit(1);
    const transport = {
      publish: () => new Promise<void>(() => undefined),
      jobState: harness.transport.jobState.bind(harness.transport),
      waitingJobs: (names: readonly string[]) => harness.transport.waitingJobs(names),
      memoryReport: () => harness.transport.memoryReport(),
    };

    await expect(run(true, { transport, publishTimeoutMs: 100 })).rejects.toThrow(
      'did not take the job',
    );
  });

  it('sends nothing for a run it cannot record', async () => {
    await emit(2);
    const database = {
      withTenant: () => Promise.reject(new Error('the audit log is not writable')),
    };

    await expect(run(true, { database })).rejects.toThrow('not writable');

    await expect(waiting(added.name)).resolves.toBe(0);
  });

  it('sends nothing of a tenant it did not count and audit', async () => {
    await emit(1);
    await emit(1, TENANT_B);
    // As if tenant B's first event arrived between the count and the send.
    const late = {
      now: () => outbox.now(),
      count: async (window: Parameters<OutboxWindowReader['count']>[0]) =>
        (await outbox.count(window)).filter((tenant) => tenant.tenantId === TENANT_A),
      page: outbox.page.bind(outbox),
    };

    await expect(run(true, { outbox: late })).resolves.toMatchObject({ sent: 1 });
    await expect(newAudit('tenant_id')).resolves.toEqual([{ tenant_id: TENANT_A }]);
  });

  it('counts a dead-lettered job and does not call it sent', async () => {
    await emit(2);
    const transport = {
      publish: harness.transport.publish.bind(harness.transport),
      memoryReport: () => harness.transport.memoryReport(),
      waitingJobs: (names: readonly string[]) => harness.transport.waitingJobs(names),
      jobState: () => Promise.resolve('failed'),
    };

    await expect(run(true, { transport })).resolves.toMatchObject({ sent: 0, failedInQueue: 2 });
  });

  it('pages through more rows than one batch holds', async () => {
    await emit(450);

    await expect(run(true)).resolves.toMatchObject({ eligible: 450, sent: 450 });
    await expect(waiting(added.name)).resolves.toBe(450);
  });

  it('stops at the queue’s high-water mark rather than fill Valkey', async () => {
    await emit(450);

    const attempt = run(true, { queueWaitingLimit: 100, roomPollMs: 20, roomTimeoutMs: 200 });

    await expect(attempt).rejects.toThrow(RepublishStalledError);
    await expect(waiting(added.name)).resolves.toBe(200);
  });

  it('runs as the shipped command does, with both logins', async () => {
    await emit(2);
    const { privateKey } = generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'der' },
      publicKeyEncoding: { type: 'spki', format: 'der' },
    });
    const config = loadRepublishConfig({
      NODE_ENV: 'test',
      DEPLOYMENT_PROFILE: 'local',
      TELEMETRY_MODE: 'off',
      LOG_LEVEL: 'silent',
      VALKEY_URL: harness.fixture.valkey.url,
      EVENTS_RELAY_DATABASE_URL: harness.fixture.postgres.urlFor('pm_relay'),
      DATABASE_URL: harness.fixture.postgres.urlFor('pm_app'),
      EVENTS_SIGNING_KEY_ID: 'k1',
      EVENTS_SIGNING_PRIVATE_KEY: privateKey.toString('base64'),
    });
    const args: RepublishArguments = {
      consumer: added.name,
      since,
      execute: { reason: 'queue-data-lost' },
    };

    await expect(runRepublishCommand(() => [added, earlier], config, args)).resolves.toMatchObject({
      sent: 2,
    });
    // This database holds two tenants, which a client installation must not.
    await expect(
      runRepublishCommand(() => [added], { ...config, deploymentProfile: 'production' }, args),
    ).rejects.toThrow(InstallationRefusedError);
    await expect(
      runRepublishCommand(() => [added], config, { ...args, consumer: 'test.unknown' }),
    ).rejects.toThrow('registered: test.added');
    await expect(waiting(added.name)).resolves.toBe(2);
  });

  const commandConfig = () => {
    const { privateKey } = generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'der' },
      publicKeyEncoding: { type: 'spki', format: 'der' },
    });
    return loadRepublishConfig({
      NODE_ENV: 'test',
      DEPLOYMENT_PROFILE: 'local',
      TELEMETRY_MODE: 'off',
      LOG_LEVEL: 'silent',
      VALKEY_URL: harness.fixture.valkey.url,
      EVENTS_RELAY_DATABASE_URL: harness.fixture.postgres.urlFor('pm_relay'),
      DATABASE_URL: harness.fixture.postgres.urlFor('pm_app'),
      EVENTS_SIGNING_KEY_ID: 'k1',
      EVENTS_SIGNING_PRIVATE_KEY: privateKey.toString('base64'),
    });
  };
  const command: RepublishArguments = {
    consumer: added.name,
    since: new Date(0),
    execute: undefined,
  };

  it.each([
    ['the application’s login as the relay’s', 'pm_app', 'pm_app'],
    ['the relay’s login as the application’s', 'pm_relay', 'pm_relay'],
  ] as const)('refuses %s, even for a dry run', async (_what, relayLogin, auditLogin) => {
    const config = commandConfig();

    await expect(
      runRepublishCommand(
        () => [added],
        {
          ...config,
          database: { ...config.database, url: harness.fixture.postgres.urlFor(relayLogin) },
          auditDatabaseUrl: harness.fixture.postgres.urlFor(auditLogin),
        },
        command,
      ),
    ).rejects.toThrow(/role/i);
  });

  it('refuses a consumer of a switched-off module', async () => {
    const config = commandConfig();
    const moduleSwitches = {
      ...config.moduleSwitches,
      isEnabled: () => false,
    };

    await expect(
      runRepublishCommand(() => [added], { ...config, moduleSwitches }, command),
    ).rejects.toThrow('cannot be switched off');
  });

  // Last: its workers stay up and would take the jobs the tests above count.
  it('has one effect when run twice, also after the queue has forgotten the first run', async () => {
    const ids = await emit(3);
    await harness.startWorkers(added, earlier);
    await run(true);
    await waitFor('the effects', () => (handled.length >= 3 ? true : undefined));

    await expect(run(true)).resolves.toMatchObject({ sent: 0, alreadyQueued: 3 });
    const queue = new Queue(queueNameFor(added.name), { connection: harness.fixture.connection });
    await queue.clean(0, 100, 'completed');
    await expect(run(true)).resolves.toMatchObject({ sent: 3, alreadyQueued: 0 });
    await waitFor('the second delivery to be taken', async () =>
      (await queue.getJobCounts('completed'))['completed'] === 3 ? true : undefined,
    );
    await queue.close();

    expect([...handled].sort()).toEqual(ids.map((id) => `${added.name} ${id}`).sort());
    await expect(harness.inboxCount(added.name)).resolves.toBe(3);
  });
});
