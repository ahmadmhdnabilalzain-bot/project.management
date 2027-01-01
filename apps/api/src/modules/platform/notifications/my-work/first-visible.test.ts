import { describe, expect, it } from 'vitest';
import { firstVisible } from './first-visible.js';

/** `rows` in order; only those in `visible` come through. Records how much each pass asked for. */
function source(rows: number, visible: readonly number[]) {
  const asked: number[] = [];
  let from = 0;
  const page = (_after: unknown, limit: number) => {
    asked.push(limit);
    const read = Array.from({ length: Math.min(limit, rows - from) }, (_, at) => from + at);
    from += read.length;
    return Promise.resolve({
      items: read.filter((row) => visible.includes(row)),
      next: from < rows ? { dueAt: null, id: String(from) } : null,
    });
  };
  return { asked, page };
}

describe('reading until enough is visible', () => {
  it('goes past hidden rows, asking for twice as much each time up to a limit', async () => {
    const { asked, page } = source(20_000, [19_999]);

    expect(await firstVisible(11, page, String)).toEqual([19_999]);
    expect(asked.slice(0, 7)).toEqual([100, 200, 400, 800, 1600, 3200, 3200]);
    expect(asked.length).toBeLessThan(12);
  });

  it('stops once it has what was wanted', async () => {
    const { asked, page } = source(1000, [0, 1, 2]);

    expect(await firstVisible(2, page, String)).toEqual([0, 1]);
    expect(asked).toEqual([100]);
  });

  it('takes an item once, however often a pass brings it', async () => {
    const { page } = source(300, [0, 150]);

    expect(await firstVisible(5, page, () => 'same')).toEqual([0]);
  });
});
