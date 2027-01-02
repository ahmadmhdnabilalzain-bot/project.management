import { describe, expect, it } from 'vitest';
import { parseQueryTree } from './query-tree.js';

const word = (text: string) => ({ word: `'${text}'` });

describe('the words a query requires', () => {
  it('reads one word, as written by the database', () => {
    expect(parseQueryTree("'slab'")).toEqual(word('slab'));
    expect(parseQueryTree("'o''neil'")).toEqual(word("o''neil"));
  });

  it('requires every word, and either side of an "or"', () => {
    expect(parseQueryTree("'roof' & 'slab' | 'wall'")).toEqual({
      any: [{ all: [word('roof'), word('slab')] }, word('wall')],
    });
  });

  it('requires both words of a phrase, wherever they stand', () => {
    expect(parseQueryTree("'fire' <-> 'door' <2> 'set'")).toEqual({
      all: [word('fire'), word('door'), word('set')],
    });
  });

  it('keeps brackets', () => {
    expect(parseQueryTree("'a' & ( 'b' | 'c' )")).toEqual({
      all: [word('a'), { any: [word('b'), word('c')] }],
    });
  });

  it('asks for nothing when the query only left words out', () => {
    expect(parseQueryTree('T')).toBeNull();
    expect(parseQueryTree('')).toBeNull();
  });

  it('refuses what it cannot read, and never guesses', () => {
    for (const tree of ['slab', "'a' &", "( 'a'", "'a' 'b'", "!'a'"]) {
      expect(() => parseQueryTree(tree)).toThrow('Unreadable query tree.');
    }
  });
});
