import { describe, expect, it, vi } from 'vitest';
import { RetiredObjects } from './retired-objects.js';

const object = (id: string) => ({ attachmentId: id, storageKey: `key-${id}` });

describe('the objects of removed, unchecked files', () => {
  it('are deleted, and one that cannot be is logged without stopping the others', async () => {
    const remove = vi.fn((key: string) =>
      key === 'key-a' ? Promise.reject(new Error('store is down')) : Promise.resolve(),
    );
    const warn = vi.fn();

    await new RetiredObjects({ delete: remove }, { warn }).discard([object('a'), object('b')]);

    expect(remove.mock.calls).toEqual([['key-a'], ['key-b']]);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ attachmentId: 'a' }),
      'Could not delete the object of a removed, unchecked file; no sweep removes it',
    );
  });
});
