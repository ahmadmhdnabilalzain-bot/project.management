import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { type BlockerReader, BlockerVisibility } from './blocker-visibility.js';

const tx = {} as TenantTransaction;
const reader = {} as BlockerReader;

describe('which blockers a reader may see', () => {
  it('is none without a register', async () => {
    await expect(new BlockerVisibility().visibleTo(tx, reader, ['a'])).resolves.toEqual([]);
  });

  it('is what the register says, and it is not asked about nothing', async () => {
    const asked: string[][] = [];
    const visibility = new BlockerVisibility();
    visibility.register((_tx, _reader, ids) => {
      asked.push([...ids]);
      return Promise.resolve(ids.slice(0, 1));
    });

    await expect(visibility.visibleTo(tx, reader, ['a', 'b'])).resolves.toEqual(['a']);
    await expect(visibility.visibleTo(tx, reader, [])).resolves.toEqual([]);
    expect(asked).toEqual([['a', 'b']]);
  });

  it('has one register', () => {
    const visibility = new BlockerVisibility();
    visibility.register(() => Promise.resolve([]));

    expect(() => {
      visibility.register(() => Promise.resolve([]));
    }).toThrow('Two registers');
  });
});
