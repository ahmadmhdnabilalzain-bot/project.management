import type { SQL, SQLWrapper } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import { getRequestContext } from '../context/request-context.js';
import { createStub } from '../../../test/support/create-stub.js';
import {
  type AppDatabase,
  InvalidProjectIdError,
  InvalidTenantIdError,
  type TenantTransaction,
  withTenant,
} from './tenant-transaction.js';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const OPTIONS = { statementTimeoutMs: 7_500 } as const;

function createFakeDatabase() {
  const calls: string[] = [];
  const statements: { sql: string; params: unknown[] }[] = [];
  const dialect = new PgDialect();
  const transaction = createStub<TenantTransaction>({
    execute: vi.fn((statement: string | SQLWrapper) => {
      const { sql, params } = dialect.sqlToQuery(statement as SQL);
      statements.push({ sql, params });
      return Promise.resolve(calls.push('set_config'));
    }),
  });
  const beginTransaction = vi.fn(async (run: (tx: TenantTransaction) => Promise<unknown>) => {
    calls.push('begin');
    const result = await run(transaction);
    calls.push('commit');
    return result;
  });
  const database = createStub<AppDatabase>({ transaction: beginTransaction });
  return { database, beginTransaction, calls, statements };
}

describe('withTenant', () => {
  it('binds the tenant inside the transaction before running the callback', async () => {
    const { database, calls } = createFakeDatabase();

    await withTenant(
      database,
      TENANT_ID,
      () => {
        calls.push('callback');
        return Promise.resolve();
      },
      OPTIONS,
    );

    expect(calls).toEqual(['begin', 'set_config', 'set_config', 'callback', 'commit']);
  });

  it('binds the tenant and the statement timeout transaction-locally, as bind parameters', async () => {
    const { database, statements } = createFakeDatabase();

    await withTenant(database, TENANT_ID, () => Promise.resolve(), OPTIONS);

    expect(statements).toEqual([
      { sql: "select set_config('app.tenant_id', $1, true)", params: [TENANT_ID] },
      { sql: "select set_config('statement_timeout', $1, true)", params: ['7500'] },
    ]);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects the statement timeout %s without touching the database',
    async (statementTimeoutMs) => {
      const { database, beginTransaction } = createFakeDatabase();

      await expect(
        withTenant(database, TENANT_ID, () => Promise.resolve(), { statementTimeoutMs }),
      ).rejects.toBeInstanceOf(RangeError);
      expect(beginTransaction).not.toHaveBeenCalled();
    },
  );

  it('returns the callback result', async () => {
    const { database } = createFakeDatabase();

    await expect(withTenant(database, TENANT_ID, () => Promise.resolve(42), OPTIONS)).resolves.toBe(
      42,
    );
  });

  it('exposes the tenant to the logging context while the callback runs, then clears it', async () => {
    const { database } = createFakeDatabase();
    let seenInside: string | undefined;

    await withTenant(
      database,
      TENANT_ID,
      () => {
        seenInside = getRequestContext()?.tenantId;
        return Promise.resolve();
      },
      OPTIONS,
    );

    expect(seenInside).toBe(TENANT_ID);
    expect(getRequestContext()?.tenantId).toBeUndefined();
  });

  it.each(['', 'not-a-uuid', "'; drop table projects; --"])(
    'rejects the non-UUID tenant id %j without touching the database',
    async (tenantId) => {
      const { database, beginTransaction } = createFakeDatabase();

      await expect(
        withTenant(database, tenantId, () => Promise.resolve(), OPTIONS),
      ).rejects.toBeInstanceOf(InvalidTenantIdError);
      expect(beginTransaction).not.toHaveBeenCalled();
    },
  );

  it('propagates callback failures so the transaction rolls back', async () => {
    const { database } = createFakeDatabase();

    await expect(
      withTenant(database, TENANT_ID, () => Promise.reject(new Error('boom')), OPTIONS),
    ).rejects.toThrow('boom');
  });

  it('binds the project transaction-locally, after the tenant, only when one is given', async () => {
    const { database, statements } = createFakeDatabase();

    await withTenant(database, TENANT_ID, () => Promise.resolve(), {
      ...OPTIONS,
      projectId: PROJECT_ID,
    });

    expect(statements.map((statement) => statement.sql)).toEqual([
      "select set_config('app.tenant_id', $1, true)",
      "select set_config('app.project_id', $1, true)",
      "select set_config('statement_timeout', $1, true)",
    ]);
    expect(statements[1]?.params).toEqual([PROJECT_ID]);
  });

  it('never sets the project variable for a tenant-only transaction', async () => {
    const { database, statements } = createFakeDatabase();

    await withTenant(database, TENANT_ID, () => Promise.resolve(), OPTIONS);

    expect(statements.some((statement) => statement.sql.includes('app.project_id'))).toBe(false);
  });

  it.each(['', 'not-a-uuid', "'; drop table projects; --"])(
    'rejects the non-UUID project id %j without touching the database',
    async (projectId) => {
      const { database, beginTransaction } = createFakeDatabase();

      await expect(
        withTenant(database, TENANT_ID, () => Promise.resolve(), { ...OPTIONS, projectId }),
      ).rejects.toBeInstanceOf(InvalidProjectIdError);
      expect(beginTransaction).not.toHaveBeenCalled();
    },
  );
});
