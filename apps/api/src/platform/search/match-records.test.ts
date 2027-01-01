import { describe, expect, it } from 'vitest';
import { matchRecords } from './match-records.js';
import type { SearchRecord } from './search-source.js';

const record = (day: number): SearchRecord => ({
  id: String(day),
  reference: null,
  titleEn: null,
  titleAr: null,
  body: [],
  updatedAt: new Date(2027, 0, day),
});

interface World {
  /** What the caller reads. */
  readonly opens: (day: number) => boolean;
  /** What matches the whole query, and how well. */
  readonly ranks: (day: number) => number | null;
}

/** Records by day, newest first. */
function world(
  days: readonly number[],
  { opens = () => true, ranks = () => 1 }: Partial<World> = {},
) {
  const asked: string[][] = [];
  return {
    asked,
    candidates: {
      ids: days.map(String),
      read: (ids: readonly string[]) => {
        asked.push([...ids]);
        return Promise.resolve(ids.map(Number).filter(opens).map(record));
      },
    },
    rank: (records: readonly SearchRecord[]) =>
      Promise.resolve(
        records.flatMap((one) => {
          const rank = ranks(Number(one.id));
          return rank === null ? [] : [{ record: one, rank }];
        }),
      ),
  };
}

const ids = (found: readonly { record: SearchRecord }[]) => found.map((one) => one.record.id);

describe('the matches of one kind', () => {
  it('counts the cap over what matched, so that near misses crowd nothing out', async () => {
    const { candidates, rank } = world([5, 4, 3, 2, 1], { ranks: (day) => (day < 4 ? 1 : null) });

    expect(ids(await matchRecords(candidates, rank, { cap: 2 }))).toEqual(['3', '2']);
  });

  it('counts the cap over what the caller opens, so that hidden records crowd nothing out', async () => {
    const { candidates, rank } = world([5, 4, 3, 2, 1], { opens: (day) => day < 4 });

    expect(ids(await matchRecords(candidates, rank, { cap: 2 }))).toEqual(['3', '2']);
  });

  it('reads no more candidates than its bound, whatever is left unmatched', async () => {
    const { candidates, rank, asked } = world([5, 4, 3, 2, 1], { ranks: () => null });

    await matchRecords(candidates, rank, { cap: 2, bound: 3 });

    expect(asked).toEqual([['5', '4'], ['3']]);
  });

  it('reads no further than it needs', async () => {
    const { candidates, rank, asked } = world([4, 3, 2, 1]);

    await matchRecords(candidates, rank, { cap: 2 });

    expect(asked).toEqual([['4', '3']]);
  });

  it('keeps the newest, and gives the best of them first', async () => {
    const { candidates, rank } = world([4, 3, 2, 1], { ranks: (day) => (day === 2 ? 9 : day) });

    expect(ids(await matchRecords(candidates, rank, { cap: 3 }))).toEqual(['2', '4', '3']);
  });

  it('reads nothing when the prefilter found nothing', async () => {
    const { candidates, rank, asked } = world([]);

    expect(await matchRecords(candidates, rank, { cap: 2 })).toEqual([]);
    expect(asked).toEqual([]);
  });
});
