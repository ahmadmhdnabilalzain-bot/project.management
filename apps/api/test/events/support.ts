import { drizzle } from 'drizzle-orm/node-postgres';
import { Redis } from 'ioredis';
import type pg from 'pg';
import { createPool } from '../../src/platform/database/create-pool.js';
import { Database } from '../../src/platform/database/database.js';
import { tenants } from '../../src/platform/database/schema/index.js';
import type { EventLogger } from '../../src/platform/events/observability/ports.js';
import type { RelaySettings } from '../../src/platform/events/relay/relay.js';
import {
  type PostgresFixture,
  type ValkeyFixture,
  startPostgres,
  startValkey,
} from '../support/infrastructure.js';

export const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

export const RELAY_SETTINGS: RelaySettings = {
  batchSize: 10,
  leaseSeconds: 30,
  pollIntervalMs: 50,
  publishTimeoutMs: 2_000,
  maxClaims: 3,
  maxRefundedFailures: 20,
  queueWaitingLimit: 10_000,
  valkeyPolicyCheckIntervalMs: 60_000,
};

/** A log sink that keeps every line, so a test can assert what was (not) logged. */
export function recordingLogger(): EventLogger & { readonly lines: string[] } {
  const lines: string[] = [];
  const write = (fields: Readonly<Record<string, unknown>>, message: string): void => {
    lines.push(JSON.stringify({ fields, message }));
  };
  return { lines, info: write, warn: write, error: write };
}

export const validPayload = () => ({
  workflow_instance_id: crypto.randomUUID(),
  record_ref: { type: 'submittal', id: crypto.randomUUID() },
  template_key: '02.submittal_review',
  outcome: 'approved' as const,
  cycle: 1,
});

export interface EventsFixture {
  readonly postgres: PostgresFixture;
  readonly valkey: ValkeyFixture;
  readonly database: Database;
  readonly relayPool: pg.Pool;
  readonly connection: Redis;
  stop(): Promise<void>;
}

/** Real Postgres (roles and migrations applied), real Valkey, one tenant, and the two runtime pools. */
export async function startEventsFixture(): Promise<EventsFixture> {
  const postgres = await startPostgres();
  const valkey = await startValkey();
  await drizzle(postgres.adminPool).insert(tenants).values({ id: TENANT_A, name: 'Tenant A' });
  const poolSettings = { poolMax: 4, connectTimeoutMs: 5_000, statementTimeoutMs: 10_000 };
  const onError = (error: Error): void => {
    throw error;
  };
  const database = new Database(
    createPool({ url: postgres.urlFor('pm_app'), ...poolSettings }, onError),
    poolSettings.statementTimeoutMs,
  );
  const relayPool = createPool({ url: postgres.urlFor('pm_relay'), ...poolSettings }, onError);
  const connection = new Redis(valkey.url, { maxRetriesPerRequest: null });
  return {
    postgres,
    valkey,
    database,
    relayPool,
    connection,
    stop: async () => {
      connection.disconnect();
      await database.onApplicationShutdown();
      await relayPool.end();
      await valkey.stop();
      await postgres.stop();
    },
  };
}
