import { describe, expect, it } from 'vitest';
import { followPages } from './pages';

const server = (pages: string[][]) => {
  const asked: string[] = [];
  const ask = (path: string) => {
    asked.push(path);
    const at = Number(/cursor=(\d+)/.exec(path)?.[1] ?? 0);
    const nextCursor = at + 1 < pages.length ? String(at + 1) : null;
    return Promise.resolve({ data: pages[at] ?? [], page: { limit: 2, nextCursor } });
  };
  return { ask, asked };
};

describe('a list the server gives in pages', () => {
  it('is read as far as the person asked, keeping what was read', async () => {
    const { ask } = server([['a'], ['b'], ['c']]);

    await expect(followPages(ask, '/list?limit=2', 2)).resolves.toEqual({
      data: ['a', 'b'],
      page: { limit: 2, nextCursor: '2' },
    });
    await expect(followPages(ask, '/list?limit=2', 3)).resolves.toMatchObject({
      data: ['a', 'b', 'c'],
      page: { nextCursor: null },
    });
  });

  it('goes past pages that hold nothing this person may see', async () => {
    const { ask } = server([[], [], ['c'], ['d']]);

    await expect(followPages(ask, '/list?limit=2', 1)).resolves.toMatchObject({
      data: ['c'],
      page: { nextCursor: '3' },
    });
  });

  it('stops after a bounded number of empty pages and says there may be more', async () => {
    const { ask, asked } = server(Array.from({ length: 100 }, () => []));

    const result = await followPages(ask, '/list?limit=2', 1);

    expect(asked).toHaveLength(11);
    expect(result.page.nextCursor).not.toBeNull();
  });
});
