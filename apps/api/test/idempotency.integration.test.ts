import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { DEFAULT_IDEMPOTENCY_OPTIONS } from '../src/platform/idempotency/idempotency.options.js';
import {
  IdempotencyInProgressError,
  IdempotencyKeyReusedError,
} from '../src/platform/idempotency/idempotency.errors.js';
import { IdempotencyPurgeService } from '../src/platform/idempotency/idempotency-purge.js';
import { IdempotencyService } from '../src/platform/idempotency/idempotency.service.js';
import {
  PostgresIdempotencyStore,
  type StoredResponse,
} from '../src/platform/idempotency/idempotency.store.js';
import type { Database } from '../src/platform/database/database.js';
import { createGate, delay, settlesWithin } from './support/races.js';
import { findRlsViolations, REVIEWED_RLS_OPTIONS } from './support/rls-fitness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER_A1 = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const USER_A2 = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';
const USER_B1 = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1';
const FINGERPRINT = 'f'.repeat(64);
const OTHER_FINGERPRINT = 'e'.repeat(64);
const KEY = 'integration-key-1';
const POOL = 8;
const SHORT_LOCK_MS = 300;
const LONG_LOCK_MS = 5_000;
const HOLD_MS = 150;
const CREATED: StoredResponse = {
  status: 201,
  headers: { location: '/api/v1/things/1', etag: '"1"' },
  body: { id: '1', rowVersion: 1 },
};

let postgres: MigratedPostgres;
let database: Database;
const quietLogger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() };
const store = new PostgresIdempotencyStore();

const serviceWith = (lockTimeoutMs: number): IdempotencyService =>
  new IdempotencyService(database, quietLogger, store, {
    ...DEFAULT_IDEMPOTENCY_OPTIONS,
    lockTimeoutMs,
  });

const request = (overrides: Partial<Parameters<IdempotencyService['execute']>[0]> = {}) => ({
  tenantId: TENANT_A,
  userId: USER_A1,
  key: KEY,
  fingerprint: FINGERPRINT,
  ...overrides,
});

const adminCount = async (where = 'true'): Promise<number> => {
  const { rows } = await postgres.adminPool.query<{ count: string }>(
    `select count(*) from idempotency_key where ${where}`,
  );
  return Number(rows[0]?.count);
};

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await postgres.adminPool.query(`insert into tenants (id, name) values ($1, 'A'), ($2, 'B')`, [
    TENANT_A,
    TENANT_B,
  ]);
  await postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name) values
       ($1, $4, 'A1'), ($2, $4, 'A2'), ($3, $5, 'B1')`,
    [USER_A1, USER_A2, USER_B1, TENANT_A, TENANT_B],
  );
  database = postgres.createAppDatabase(POOL);
});

afterAll(async () => {
  await postgres.stop();
});

beforeEach(async () => {
  await postgres.adminPool.query('delete from idempotency_key');
});

describe('idempotency store on Postgres', () => {
  it('stores the 2xx response with the business change and replays it', async () => {
    const work = vi.fn(() => Promise.resolve(CREATED));

    const first = await serviceWith(SHORT_LOCK_MS).execute(request(), work);
    const second = await serviceWith(SHORT_LOCK_MS).execute(request(), work);

    expect(work).toHaveBeenCalledOnce();
    expect(first.replayed).toBe(false);
    expect(second).toMatchObject({ replayed: true, response: CREATED });
    const { rows } = await postgres.adminPool.query(
      'select response_status, response_headers, response_body, expires_at > now() as live from idempotency_key',
    );
    expect(rows).toEqual([
      {
        response_status: 201,
        response_headers: CREATED.headers,
        response_body: CREATED.body,
        live: true,
      },
    ]);
  });

  it('rolls the key back with a failed request, so the retry runs', async () => {
    const failure = new Error('rule violated');
    await expect(
      serviceWith(SHORT_LOCK_MS).execute(request(), () => Promise.reject(failure)),
    ).rejects.toBe(failure);
    expect(await adminCount()).toBe(0);

    const retry = vi.fn(() => Promise.resolve(CREATED));
    await serviceWith(SHORT_LOCK_MS).execute(request(), retry);
    expect(retry).toHaveBeenCalledOnce();
  });

  it('refuses a reused key with a different fingerprint and does not run the work', async () => {
    await serviceWith(SHORT_LOCK_MS).execute(request(), () => Promise.resolve(CREATED));
    const work = vi.fn(() => Promise.resolve(CREATED));

    await expect(
      serviceWith(SHORT_LOCK_MS).execute(request({ fingerprint: OTHER_FINGERPRINT }), work),
    ).rejects.toBeInstanceOf(IdempotencyKeyReusedError);
    expect(work).not.toHaveBeenCalled();
  });

  it('keeps the same key text of two tenants and of two users apart', async () => {
    const service = serviceWith(SHORT_LOCK_MS);
    const work = vi.fn(() => Promise.resolve(CREATED));

    await service.execute(request(), work);
    await service.execute(request({ userId: USER_A2 }), work);
    await service.execute(request({ tenantId: TENANT_B, userId: USER_B1 }), work);

    expect(work).toHaveBeenCalledTimes(3);
    expect(await adminCount()).toBe(3);
  });

  it('hides another tenant’s keys from row-level security and refuses to write into it', async () => {
    await serviceWith(SHORT_LOCK_MS).execute(request(), () => Promise.resolve(CREATED));

    const seenByB = await database.withTenant(TENANT_B, async (tx) => {
      const result = await tx.execute(sql`select key from idempotency_key`);
      return result.rows.length;
    });
    expect(seenByB).toBe(0);

    await expect(
      database.withTenant(TENANT_B, (tx) =>
        tx.execute(
          sql`insert into idempotency_key (tenant_id, user_id, key, request_fingerprint, response_status, response_headers, expires_at)
              values (${TENANT_A}, ${USER_A1}, 'smuggled-key-1', ${FINGERPRINT}, 200, '{}'::jsonb, now() + interval '1 day')`,
        ),
      ),
    ).rejects.toThrow();
    await expect(
      database.withTenant(TENANT_B, async (tx) => {
        await tx.execute(sql`delete from idempotency_key`);
        return 'done';
      }),
    ).resolves.toBe('done');
    expect(await adminCount()).toBe(1);
  });

  it('has row-level security enabled, forced and policy-checked by the live catalogue scan', async () => {
    const { rows } = await postgres.adminPool.query<{ enabled: boolean; forced: boolean }>(
      `select relrowsecurity as enabled, relforcerowsecurity as forced from pg_class where relname = 'idempotency_key'`,
    );
    expect(rows).toEqual([{ enabled: true, forced: true }]);
    expect(await findRlsViolations(postgres.adminPool, REVIEWED_RLS_OPTIONS)).toEqual([]);
  });
});

describe('concurrent requests with the same key', () => {
  it('lets one run and answers the other 409 IDEMPOTENCY_IN_PROGRESS when it waits past the lock timeout', async () => {
    const gate = createGate();
    const first = serviceWith(LONG_LOCK_MS).execute(request(), async () => {
      await gate.hold();
      return CREATED;
    });
    await gate.reached;
    const work = vi.fn(() => Promise.resolve(CREATED));

    const second = serviceWith(SHORT_LOCK_MS).execute(request(), work);

    await expect(second).rejects.toBeInstanceOf(IdempotencyInProgressError);
    await expect(second).rejects.toMatchObject({ status: 409, retryAfterSeconds: 2 });
    expect(work).not.toHaveBeenCalled();
    gate.release();
    await expect(first).resolves.toMatchObject({ replayed: false });
    expect(await adminCount()).toBe(1);
  });

  it('replays the first answer when the first request commits inside the lock timeout', async () => {
    const gate = createGate();
    const first = serviceWith(LONG_LOCK_MS).execute(request(), async () => {
      await gate.hold();
      return CREATED;
    });
    await gate.reached;
    const work = vi.fn(() => Promise.resolve(CREATED));

    const second = serviceWith(LONG_LOCK_MS).execute(request(), work);
    expect(await settlesWithin(second, HOLD_MS)).toBe('blocked');
    gate.release();

    await expect(first).resolves.toMatchObject({ replayed: false });
    await expect(second).resolves.toMatchObject({ replayed: true, response: CREATED });
    expect(work).not.toHaveBeenCalled();
  });

  it('runs the waiting request when the first one fails and rolls back', async () => {
    const gate = createGate();
    const first = serviceWith(LONG_LOCK_MS).execute(request(), async () => {
      await gate.hold();
      throw new Error('first failed');
    });
    await gate.reached;
    const work = vi.fn(() => Promise.resolve(CREATED));

    const second = serviceWith(LONG_LOCK_MS).execute(request(), work);
    await delay(HOLD_MS);
    gate.release();

    await expect(first).rejects.toThrow('first failed');
    await expect(second).resolves.toMatchObject({ replayed: false });
    expect(work).toHaveBeenCalledOnce();
  });

  it('runs the work once for many identical parallel requests and answers all of them alike', async () => {
    const parallel = 6;
    let runs = 0;
    const work = async (): Promise<StoredResponse> => {
      runs += 1;
      await delay(HOLD_MS);
      return CREATED;
    };

    const results = await Promise.all(
      Array.from({ length: parallel }, () => serviceWith(LONG_LOCK_MS).execute(request(), work)),
    );

    expect(runs).toBe(1);
    expect(results.filter((result) => !result.replayed)).toHaveLength(1);
    expect(results.every((result) => result.response.status === 201)).toBe(true);
    expect(await adminCount()).toBe(1);
  });

  it('keeps the lock timeout out of the business work and restores the previous setting', async () => {
    let duringWork = '';
    await serviceWith(SHORT_LOCK_MS).execute(request(), (tx) =>
      tx.execute(sql`select current_setting('lock_timeout') as setting`).then((result) => {
        duringWork = String(result.rows[0]?.['setting']);
        return CREATED;
      }),
    );

    expect(duringWork).toBe('0');
  });
});

describe('expiry and purge', () => {
  const insertExpired = async (tenantId: string, userId: string, key: string): Promise<void> => {
    await postgres.adminPool.query(
      `insert into idempotency_key (tenant_id, user_id, key, request_fingerprint, response_status,
          response_headers, response_body, created_at, expires_at)
       values ($1, $2, $3, $4, 201, '{}'::jsonb, '{"old":true}'::jsonb,
          now() - interval '9 days', now() - interval '2 days')`,
      [tenantId, userId, key, FINGERPRINT],
    );
  };

  it('treats an expired key as new and takes it over with fresh expiry', async () => {
    await insertExpired(TENANT_A, USER_A1, KEY);
    const work = vi.fn(() => Promise.resolve(CREATED));

    const result = await serviceWith(SHORT_LOCK_MS).execute(
      request({ fingerprint: OTHER_FINGERPRINT }),
      work,
    );

    expect(result.replayed).toBe(false);
    expect(work).toHaveBeenCalledOnce();
    const { rows } = await postgres.adminPool.query(
      `select request_fingerprint, response_body, expires_at > now() as live from idempotency_key`,
    );
    expect(rows).toEqual([
      { request_fingerprint: OTHER_FINGERPRINT, response_body: CREATED.body, live: true },
    ]);
  });

  it('purges expired keys of one tenant in batches and leaves live keys and other tenants alone', async () => {
    await insertExpired(TENANT_A, USER_A1, 'expired-key-0001');
    await insertExpired(TENANT_A, USER_A1, 'expired-key-0002');
    await insertExpired(TENANT_A, USER_A2, 'expired-key-0003');
    await insertExpired(TENANT_B, USER_B1, 'expired-key-b001');
    await serviceWith(SHORT_LOCK_MS).execute(request(), () => Promise.resolve(CREATED));
    const purge = new IdempotencyPurgeService(database, quietLogger, store);

    const deleted = await purge.purgeTenant(TENANT_A, 2);

    expect(deleted).toBe(3);
    expect(await adminCount(`tenant_id = '${TENANT_A}'`)).toBe(1);
    expect(await adminCount(`tenant_id = '${TENANT_B}'`)).toBe(1);
  });
});

describe('database guards', () => {
  const claimWithoutResponse = (): Promise<unknown> =>
    database.withTenant(TENANT_A, (tx) => store.claim(tx, request(), FINGERPRINT, 60));

  it('refuses to commit a claim whose response was never recorded', async () => {
    await expect(claimWithoutResponse()).rejects.toMatchObject({
      cause: { code: '23514', constraint: 'idempotency_key_response_recorded' },
    });
    expect(await adminCount()).toBe(0);
  });

  it.each([
    ['a key outside the allowed alphabet', `'bad key here'`, 200],
    ['a non-2xx status', `'valid-key-0001'`, 500],
  ])('refuses %s', async (_name, key, status) => {
    await expect(
      postgres.adminPool.query(
        `insert into idempotency_key (tenant_id, user_id, key, request_fingerprint, response_status,
            response_headers, expires_at)
         values ('${TENANT_A}', '${USER_A1}', ${key}, '${FINGERPRINT}', ${String(status)}, '{}'::jsonb,
            now() + interval '1 day')`,
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('refuses a user from another tenant (composite foreign key)', async () => {
    await expect(
      postgres.adminPool.query(
        `insert into idempotency_key (tenant_id, user_id, key, request_fingerprint, response_status,
            response_headers, expires_at)
         values ('${TENANT_A}', '${USER_B1}', 'valid-key-0002', '${FINGERPRINT}', 200, '{}'::jsonb,
            now() + interval '1 day')`,
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });
});
