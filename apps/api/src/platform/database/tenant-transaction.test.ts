import { describe, expect, it, vi } from 'vitest';
import { getRequestContext } from '../context/request-context.js';
import { createStub } from '../../../test/support/create-stub.js';
import {
  type AppDatabase,
  InvalidTenantIdError,
  type TenantTransaction,
  withTenant,
} from './tenant-transaction.js';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';

function createFakeDatabase() {
  const calls: string[] = [];
  const transaction = createStub<TenantTransaction>({
    execute: vi.fn(() => Promise.resolve(calls.push('set_config'))),
  });
  const beginTransaction = vi.fn(async (run: (tx: TenantTransaction) => Promise<unknown>) => {
    calls.push('begin');
    const result = await run(transaction);
    calls.push('commit');
    return result;
  });
  const database = createStub<AppDatabase>({ transaction: beginTransaction });
  return { database, beginTransaction, calls };
}

describe('withTenant', () => {
  it('binds the tenant inside the transaction before running the callback', async () => {
    const { database, calls } = createFakeDatabase();

    await withTenant(database, TENANT_ID, () => {
      calls.push('callback');
      return Promise.resolve();
    });

    expect(calls).toEqual(['begin', 'set_config', 'callback', 'commit']);
  });

  it('returns the callback result', async () => {
    const { database } = createFakeDatabase();

    await expect(withTenant(database, TENANT_ID, () => Promise.resolve(42))).resolves.toBe(42);
  });

  it('exposes the tenant to the logging context while the callback runs, then clears it', async () => {
    const { database } = createFakeDatabase();
    let seenInside: string | undefined;

    await withTenant(database, TENANT_ID, () => {
      seenInside = getRequestContext()?.tenantId;
      return Promise.resolve();
    });

    expect(seenInside).toBe(TENANT_ID);
    expect(getRequestContext()?.tenantId).toBeUndefined();
  });

  it.each(['', 'not-a-uuid', "'; drop table projects; --"])(
    'rejects the non-UUID tenant id %j without touching the database',
    async (tenantId) => {
      const { database, beginTransaction } = createFakeDatabase();

      await expect(withTenant(database, tenantId, () => Promise.resolve())).rejects.toBeInstanceOf(
        InvalidTenantIdError,
      );
      expect(beginTransaction).not.toHaveBeenCalled();
    },
  );

  it('propagates callback failures so the transaction rolls back', async () => {
    const { database } = createFakeDatabase();

    await expect(
      withTenant(database, TENANT_ID, () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
  });
});
