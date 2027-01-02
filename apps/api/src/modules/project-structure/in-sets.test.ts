import { describe, expect, it } from 'vitest';
import { inSets, SET_SIZE } from './in-sets.js';

describe('items in sets', () => {
  it.each([
    [0, []],
    [1, [1]],
    [SET_SIZE, [SET_SIZE]],
    [2 * SET_SIZE + 1, [SET_SIZE, SET_SIZE, 1]],
  ])('splits %i items in order and drops none', (count, sizes) => {
    const items = Array.from({ length: count }, (_, at) => at);

    const sets = inSets(items);

    expect(sets.map((set) => set.length)).toEqual(sizes);
    expect(sets.flat()).toEqual(items);
  });
});
