import type { SQL, SQLWrapper } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import { getRequestContext } from '../context/request-context.js';
import { createStub } from '../../../test/support/create-stub.js';
import { InvalidScopeError, type RequestScope, withScope } from './scope-transaction.js';
import {
  type AppDatabase,
  InvalidTenantIdError,
  type TenantTransaction,
} from './tenant-transaction.js';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const ORG_ID = '33333333-3333-4333-8333-333333333333';
const PARTICIPANT_ID = '44444444-4444-4444-8444-444444444444';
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

/** name -> value for every set_config statement; the timeout names itself in the SQL text. */
const settings = (statements: { sql: string; params: unknown[] }[]) =>
  Object.fromEntries(
    statements.map(({ sql, params }) => [
      /set_config\('([^']+)'/.exec(sql)?.[1] ?? '',
      params[0] as string,
    ]),
  );

describe('withScope', () => {
  it('binds every provided setting transaction-locally, as bind parameters, before the callback', async () => {
    const { database, calls, statements } = createFakeDatabase();
    const scope: RequestScope = {
      tenantId: TENANT_ID,
      projectId: PROJECT_ID,
      partyOrgId: ORG_ID,
      participantId: PARTICIPANT_ID,
      principalKeys: ['role:7:site_engineer', 'user:42', 'role:7:site_engineer'],
    };

    await withScope(
      database,
      scope,
      () => {
        calls.push('callback');
        return Promise.resolve();
      },
      OPTIONS,
    );

    expect(calls).toEqual(['begin', ...Array<string>(6).fill('set_config'), 'callback', 'commit']);
    expect(statements.map(({ sql }) => sql)).toEqual([
      "select set_config('app.tenant_id', $1, true)",
      "select set_config('app.project_id', $1, true)",
      "select set_config('app.party_org_id', $1, true)",
      "select set_config('app.participant_id', $1, true)",
      "select set_config('app.principal_keys', $1, true)",
      "select set_config('statement_timeout', $1, true)",
    ]);
    expect(settings(statements)).toEqual({
      'app.tenant_id': TENANT_ID,
      'app.project_id': PROJECT_ID,
      'app.party_org_id': ORG_ID,
      'app.participant_id': PARTICIPANT_ID,
      // sorted and de-duplicated, so the value is stable per caller
      'app.principal_keys': 'role:7:site_engineer,user:42',
      statement_timeout: '7500',
    });
  });

  it('binds the system writer a job acts as, and refuses any it does not know', async () => {
    const { database, statements } = createFakeDatabase();
    const scope = { tenantId: TENANT_ID, systemWriter: 'file_generator' } as const;

    await withScope(database, scope, () => Promise.resolve(), OPTIONS);

    expect(settings(statements)).toMatchObject({ 'app.system_writer': 'file_generator' });
    await expect(
      withScope(
        database,
        { tenantId: TENANT_ID, systemWriter: 'anything' as 'file_generator' },
        () => Promise.resolve(),
        OPTIONS,
      ),
    ).rejects.toMatchObject({ field: 'systemWriter' });
  });

  it('leaves a setting the scope does not provide unset, so policies read NULL and fail closed', async () => {
    const { database, statements } = createFakeDatabase();

    await withScope(database, { tenantId: TENANT_ID }, () => Promise.resolve(), OPTIONS);

    expect(settings(statements)).toEqual({
      'app.tenant_id': TENANT_ID,
      statement_timeout: '7500',
    });
  });

  it('returns the callback result and exposes the tenant to the logging context, then clears it', async () => {
    const { database } = createFakeDatabase();
    let seenInside: string | undefined;

    const result = await withScope(
      database,
      { tenantId: TENANT_ID, projectId: PROJECT_ID },
      () => {
        seenInside = getRequestContext()?.tenantId;
        return Promise.resolve(42);
      },
      OPTIONS,
    );

    expect(result).toBe(42);
    expect(seenInside).toBe(TENANT_ID);
    expect(getRequestContext()?.tenantId).toBeUndefined();
  });

  it('propagates callback failures so the transaction rolls back', async () => {
    const { database } = createFakeDatabase();

    await expect(
      withScope(
        database,
        { tenantId: TENANT_ID },
        () => Promise.reject(new Error('boom')),
        OPTIONS,
      ),
    ).rejects.toThrow('boom');
  });

  it.each(['', 'not-a-uuid', "'; drop table projects; --"])(
    'rejects the non-UUID tenant id %j without touching the database',
    async (tenantId) => {
      const { database, beginTransaction } = createFakeDatabase();

      await expect(
        withScope(database, { tenantId }, () => Promise.resolve(), OPTIONS),
      ).rejects.toBeInstanceOf(InvalidTenantIdError);
      expect(beginTransaction).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['projectId', { projectId: 'nope' }],
    ['partyOrgId', { partyOrgId: '' }],
    ['participantId', { participantId: PROJECT_ID.slice(1) }],
    ['principalKeys', { principalKeys: ['user 42'] }],
    ['principalKeys', { principalKeys: ['a,b'] }],
    ['principalKeys', { principalKeys: [''] }],
    ['principalKeys', { principalKeys: ['k'.repeat(129)] }],
    ['principalKeys', { principalKeys: Array.from({ length: 65 }, (_, index) => `k${index}`) }],
  ] as const)('rejects an invalid %s without touching the database', async (field, extra) => {
    const { database, beginTransaction } = createFakeDatabase();

    const attempt = withScope(
      database,
      { tenantId: TENANT_ID, ...extra },
      () => Promise.resolve(),
      OPTIONS,
    );

    await expect(attempt).rejects.toBeInstanceOf(InvalidScopeError);
    await expect(attempt).rejects.toMatchObject({ field });
    expect(beginTransaction).not.toHaveBeenCalled();
  });

  it.each([0, -1, 1.5, Number.NaN])(
    'rejects the statement timeout %s without touching the database',
    async (statementTimeoutMs) => {
      const { database, beginTransaction } = createFakeDatabase();

      await expect(
        withScope(database, { tenantId: TENANT_ID }, () => Promise.resolve(), {
          statementTimeoutMs,
        }),
      ).rejects.toBeInstanceOf(RangeError);
      expect(beginTransaction).not.toHaveBeenCalled();
    },
  );
});
