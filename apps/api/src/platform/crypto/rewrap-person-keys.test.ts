import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import type { KeyHolders } from './key-holders.js';
import { rewrapPersonKeys } from './rewrap-person-keys.js';

const oneHolder: KeyHolders = {
  list: () => Promise.resolve(['holder']),
  run: (_holder, work) => work(createStub<TenantTransaction>({})),
};

describe('rewrapPersonKeys', () => {
  it('moves every person on every older version', async () => {
    const byVersion = new Map([
      ['transit:pm-person-data-kek:v1', ['a', 'b']],
      ['transit:pm-person-data-kek:v2', ['c']],
    ]);
    const rewrap = vi.fn((_tx: TenantTransaction, subject: string) => {
      for (const [id, people] of byVersion) {
        byVersion.set(
          id,
          people.filter((person) => person !== subject),
        );
      }
      return Promise.resolve(1);
    });
    const subjectsWrappedBy = (_tx: TenantTransaction, id: string) =>
      Promise.resolve(byVersion.get(id) ?? []);

    await expect(rewrapPersonKeys(oneHolder, { subjectsWrappedBy, rewrap }, 3)).resolves.toBe(3);
    expect(rewrap).toHaveBeenCalledTimes(3);
  });

  it('stops instead of looping when a key does not move', async () => {
    const keys = {
      subjectsWrappedBy: () => Promise.resolve(['a']),
      rewrap: () => Promise.resolve(0),
    };

    await expect(rewrapPersonKeys(oneHolder, keys, 2)).rejects.toThrow('did not move');
  });

  it('carries on when a whole batch is erased while it is being moved', async () => {
    const lists = [['a'], [], []];
    const keys = {
      subjectsWrappedBy: () => Promise.resolve(lists.shift() ?? []),
      rewrap: () => Promise.resolve(0),
    };

    await expect(rewrapPersonKeys(oneHolder, keys, 2)).resolves.toBe(0);
  });

  it('has nothing to do on the first version', async () => {
    const keys = { subjectsWrappedBy: vi.fn(), rewrap: vi.fn() };

    await expect(rewrapPersonKeys(oneHolder, keys, 1)).resolves.toBe(0);
    expect(keys.subjectsWrappedBy).not.toHaveBeenCalled();
  });
});
