import type { EventEnvelope } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { systemClock } from '../../src/platform/events/clock.js';
import { DeliveryDeferred } from '../../src/platform/events/consumers/effect-failure.js';
import {
  createTableJobStore,
  leasedJobColumns,
} from '../../src/platform/events/consumers/leased-job-store.js';
import {
  defineOutsideEffectConsumer,
  type OutsideEffectSpec,
} from '../../src/platform/events/consumers/outside-effect.js';
import {
  runConsumerDelivery,
  type ConsumerRuntime,
} from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventMetrics } from '../../src/platform/events/observability/ports.js';
import { RuntimeHarness } from './runtime-harness.js';
import { signedEnvelopeFor, TENANT_A } from './support.js';

/** A feature's job table, here only to prove the port: no migration creates one. */
const effectJob = pgTable('test_effect_job', {
  ...leasedJobColumns(),
  tenantId: uuid('tenant_id').notNull(),
  result: text('result'),
});

export const CANARY = 'CANARY-EFFECT-CONTENT';

export const harness = new RuntimeHarness();

/** Starts the containers and the test-only job table; call `harness.stop()` after. */
export async function startEffectHarness(): Promise<void> {
  await harness.start();
  await harness.fixture.postgres.adminPool.query(`
    create table test_effect_job (
      id uuid primary key,
      tenant_id uuid not null,
      status text not null default 'queued'
        check (status in ('queued', 'running', 'succeeded', 'failed')),
      lease_token uuid,
      lease_until timestamptz,
      expired_leases integer not null default 0,
      failure_code text,
      result text
    );
    alter table test_effect_job enable row level security;
    alter table test_effect_job force row level security;
    create policy tenant_isolation on test_effect_job for all to pm_app
      using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
    create policy frozen_rows on test_effect_job as restrictive for update to pm_app
      using (result is distinct from 'frozen');
    grant select, update on test_effect_job to pm_app;
  `);
}

/** Holds an effect open until the test lets it go. */
export function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

type Spec = OutsideEffectSpec<string, string>;

/** A consumer whose effect is `run`; `calls` and `records` show what really happened. */
export function effectConsumer(run: Spec['effect'], overrides: Partial<Spec> = {}) {
  const calls: { effectId: string; input: string; signal: AbortSignal }[] = [];
  const records: string[] = [];
  const consumer = defineOutsideEffectConsumer<string, string>({
    name: `alpha.effect-${crypto.randomUUID().slice(0, 8)}`,
    module: 'workflow',
    subscribes: ['workflow.closed.v1'],
    ordering: 'none',
    runAs: { systemCapability: 'test.effect' },
    maxAttempts: 3,
    jobs: createTableJobStore(effectJob),
    timeoutMs: 2_000,
    leaseMs: 60_000,
    jobId: ({ envelope }) => envelope.aggregateId,
    prepare: ({ jobId }) => Promise.resolve(`input-of-${jobId}`),
    effect: (context) => {
      calls.push(context);
      return run(context);
    },
    record: async ({ tx, jobId, result }) => {
      records.push(result);
      await tx.execute(sql`update test_effect_job set result = ${result} where id = ${jobId}`);
    },
    ...overrides,
  });
  return { consumer, calls, records };
}

export async function newJob(
  consumerName: string,
): Promise<{ id: string; envelope: EventEnvelope }> {
  const id = crypto.randomUUID();
  await harness.fixture.postgres.adminPool.query(
    'insert into test_effect_job (id, tenant_id) values ($1, $2)',
    [id, TENANT_A],
  );
  return { id, envelope: await signedEnvelopeFor(consumerName, harness.keys, { aggregateId: id }) };
}

export async function jobRow(id: string) {
  const { rows } = await harness.fixture.postgres.adminPool.query<{
    status: string;
    lease_token: string | null;
    failure_code: string | null;
    expired_leases: number;
    result: string | null;
  }>(
    'select status, lease_token, failure_code, expired_leases, result from test_effect_job where id = $1',
    [id],
  );
  const [row] = rows;
  if (row === undefined) {
    throw new Error('no such job');
  }
  return row;
}

export async function expireLease(id: string): Promise<void> {
  await harness.fixture.postgres.adminPool.query(
    "update test_effect_job set lease_until = now() - interval '1 second' where id = $1",
    [id],
  );
}

export const runtime = (database: ConsumerRuntime['database'] = harness.fixture.database) => ({
  database,
  keys: harness.keys.verifyOnly(),
  clock: systemClock,
  logger: harness.logger,
  metrics: new InMemoryEventMetrics(),
});

/** What a delivery came to: its outcome, `deferred`, or the reason code it failed with. */
export async function deliver(
  consumer: ReturnType<typeof effectConsumer>['consumer'],
  envelope: EventEnvelope,
  options: { attempt?: number; database?: ConsumerRuntime['database'] } = {},
): Promise<string> {
  try {
    return await runConsumerDelivery(runtime(options.database), consumer, envelope, {
      attempt: options.attempt ?? 1,
    });
  } catch (error) {
    return error instanceof DeliveryDeferred ? 'deferred' : (error as Error).message;
  }
}

/** A process that dies after `alive` transactions: nothing it tries afterwards reaches the database. */
export function diesAfter(alive: number): ConsumerRuntime['database'] {
  let used = 0;
  const { database } = harness.fixture;
  const admit = (): void => {
    used += 1;
    if (used > alive) {
      throw new Error('the process is dead');
    }
  };
  return {
    withTenant: async (tenantId, fn) => {
      admit();
      return database.withTenant(tenantId, fn);
    },
    withScope: async (scope, fn) => {
      admit();
      return database.withScope(scope, fn);
    },
  };
}
