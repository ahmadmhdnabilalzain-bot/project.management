import { describe, expect, it, vi } from 'vitest';
import { deferredDatabase } from './deferred-database.js';

describe('deferredDatabase', () => {
  it('refuses to be used before a process binds its database', () => {
    expect(() => deferredDatabase().withTenant('t', () => Promise.resolve(1))).toThrow(
      /bound no database/,
    );
  });

  it('hands every call to the bound database', async () => {
    const withTenant = vi.fn().mockResolvedValue(1);
    const withScope = vi.fn().mockResolvedValue(2);
    const deferred = deferredDatabase();
    deferred.bind({ withTenant, withScope });
    const work = (): Promise<number> => Promise.resolve(0);

    await expect(deferred.withTenant('t', work)).resolves.toBe(1);
    await expect(deferred.withScope({ tenantId: 't' }, work)).resolves.toBe(2);
    expect(withTenant).toHaveBeenCalledWith('t', work);
    expect(withScope).toHaveBeenCalledWith({ tenantId: 't' }, work);
  });
});
