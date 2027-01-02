import { describe, expect, it } from 'vitest';
import { MemoryStore } from './memory-store.js';
import { claim } from './owner.js';

async function filled() {
  const store = new MemoryStore();
  await claim(store, 'first:company');
  for (const key of ['cache:list', 'drawing:d', 'sheet:d', 'outbox:e', 'photo:p']) {
    await store.write(key, 'kept');
  }
  return store;
}

describe('a phone that passes hands', () => {
  it('keeps everything for the same writer', async () => {
    const store = await filled();

    await claim(store, 'first:company');

    expect(await store.keys('')).toHaveLength(6);
  });

  it.each(['second:company', 'first:another-company'])(
    'shows %s nothing of the earlier writer, and keeps their unsent work',
    async (writer) => {
      const store = await filled();

      await claim(store, writer);

      expect((await store.keys('')).sort()).toEqual(['outbox:e', 'owner', 'photo:p']);
    },
  );
});
