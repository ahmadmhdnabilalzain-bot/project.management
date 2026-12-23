/** The recurring job that deletes expired idempotency keys, as `pm_app` on one installation. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import { idempotencyPurgeJob } from '../src/platform/idempotency/idempotency-purge.job.js';
import { REGISTERED_JOBS } from '../src/platform/jobs/registered-jobs.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';

let postgres: MigratedPostgres;
let database: Database;
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await postgres.adminPool.query(`insert into tenants (id, name) values ($1, 'A')`, [TENANT]);
  await postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'A1')`,
    [USER, TENANT],
  );
  database = postgres.createAppDatabase(2);
});

afterAll(async () => {
  await postgres.stop();
});

/** A recorded response (a claim without one cannot commit), expiring `seconds` from now. */
const row = (key: string, seconds: number) =>
  postgres.adminPool.query(
    `insert into idempotency_key (tenant_id, user_id, key, request_fingerprint, response_status,
       response_headers, created_at, expires_at)
     values ($1, $2, $3, $4, 201, '{}', now() - interval '2 days', now() + make_interval(secs => $5::int))`,
    [TENANT, USER, key, 'f'.repeat(64), seconds],
  );

describe('the idempotency-purge job', () => {
  it('is registered, and one run deletes expired keys and leaves live ones', async () => {
    expect(REGISTERED_JOBS).toContain(idempotencyPurgeJob);
    await row('expired-key-0001', -60);
    await row('live-key-0001', 3_600);
    const plan = idempotencyPurgeJob.create({
      database,
      storage: null,
      orphanSweep: 'off',
      logger,
    });
    if (!('run' in plan)) {
      throw new Error('the job did not plan a run');
    }

    const summary = await plan.run({
      signal: new AbortController().signal,
      state: { read: () => Promise.resolve(undefined), write: () => Promise.resolve() },
    });

    expect(summary).toEqual({ deleted: 1 });
    const { rows } = await postgres.adminPool.query<{ key: string }>(
      'select key from idempotency_key',
    );
    expect(rows.map((entry) => entry.key)).toEqual(['live-key-0001']);
  });
});
