import { describe, expect, it } from 'vitest';
import { newestSeen } from './newest-seen.js';

const record = (day: number) => ({ id: String(day), updatedAt: new Date(2027, 0, day) });

describe('the newest records a caller sees', () => {
  it('counts the cap over what is seen, so that hidden records crowd nothing out', async () => {
    // Newest first, and the newest two are not the caller's to open.
    const ids = ['5', '4', '3', '2', '1'];
    const seen = (chunk: readonly string[]) =>
      Promise.resolve(
        chunk
          .map(Number)
          .filter((day) => day < 4)
          .map(record),
      );

    const found = await newestSeen(ids, seen, { cap: 2, chunk: 2 });

    expect(found.map((one) => one.id)).toEqual(['3', '2']);
  });

  it('reads in pieces, and no further than it needs', async () => {
    const asked: string[][] = [];
    const seen = (chunk: readonly string[]) => {
      asked.push([...chunk]);
      return Promise.resolve(chunk.map(Number).map(record));
    };

    await newestSeen(['4', '3', '2', '1'], seen, { cap: 2, chunk: 2 });

    expect(asked).toEqual([['4', '3']]);
  });
});
