import { describe, expect, it } from 'vitest';
import { computeEffectiveWeights } from './effective-weights.js';
import { rollUp } from './rollup.js';
import { buildTree } from './tree.js';
import { equalWeightSet } from './weights.js';

const tree = buildTree([
  { id: 'P', parentId: null, code: 'P', sortOrder: 0 },
  { id: 'A', parentId: 'P', code: 'A', sortOrder: 0 },
  { id: 'B', parentId: 'P', code: 'B', sortOrder: 1 },
]);
const { nanoByLeaf } = computeEffectiveWeights(tree, equalWeightSet(tree));
const root = (ppmByLeaf: Map<string, number>): number | null | undefined =>
  rollUp(tree, nanoByLeaf, ppmByLeaf).byNode.get('P')?.ppm;

describe('rollUp', () => {
  it('is 0% when every leaf is 0 and 100% when every leaf is 100%', () => {
    expect(
      root(
        new Map([
          ['A', 0],
          ['B', 0],
        ]),
      ),
    ).toBe(0);
    expect(
      root(
        new Map([
          ['A', 1_000_000],
          ['B', 1_000_000],
        ]),
      ),
    ).toBe(1_000_000);
  });

  it('counts a leaf with no entry as 0', () => {
    expect(root(new Map([['A', 1_000_000]]))).toBe(500_000);
  });

  it('is the leaf value for a single child', () => {
    const single = buildTree([
      { id: 'P', parentId: null, code: 'P', sortOrder: 0 },
      { id: 'A', parentId: 'P', code: 'A', sortOrder: 0 },
    ]);
    const weights = computeEffectiveWeights(single, new Map([['A', 10_000]])).nanoByLeaf;
    const result = rollUp(single, weights, new Map([['A', 123_457]]));
    expect(result.byNode.get('P')?.ppm).toBe(123_457);
  });

  it('excludes a leaf without a weight and lists it', () => {
    const partial = new Map([['A', nanoByLeaf.get('A') ?? 0n]]);
    const result = rollUp(
      tree,
      partial,
      new Map([
        ['A', 400_000],
        ['B', 900_000],
      ]),
    );
    expect(result.excludedLeafIds).toEqual(['B']);
    expect(result.byNode.get('P')?.ppm).toBe(400_000);
  });

  it('gives n/a for a node with no weighted leaf, and a zero-weight leaf counts for nothing', () => {
    const none = rollUp(tree, new Map(), new Map());
    expect(none.byNode.get('P')).toMatchObject({ ppm: null, reportedBp: null, wsub: 0n });
    const zero = rollUp(
      tree,
      new Map([
        ['A', 0n],
        ['B', 1000n],
      ]),
      new Map([
        ['A', 1_000_000],
        ['B', 250_000],
      ]),
    );
    expect(zero.byNode.get('P')?.ppm).toBe(250_000);
  });

  it('exposes the exact numerator so incremental updates stay drift-free', () => {
    const result = rollUp(
      tree,
      nanoByLeaf,
      new Map([
        ['A', 3],
        ['B', 4],
      ]),
    );
    expect(result.byNode.get('P')?.num).toBe(500_000_000n * 3n + 500_000_000n * 4n);
  });

  it('refuses a ppm or weight for a node that is not a leaf, or out of range', () => {
    expect(() => rollUp(tree, nanoByLeaf, new Map([['P', 1]]))).toThrow(/not a leaf/u);
    expect(() =>
      rollUp(
        tree,
        new Map([
          ['A', 1n],
          ['ghost', 1n],
        ]),
        new Map(),
      ),
    ).toThrow(/not a leaf/u);
    expect(() => rollUp(tree, nanoByLeaf, new Map([['A', 1_000_001]]))).toThrow(/between/u);
    expect(() => rollUp(tree, new Map([['A', -1n]]), new Map())).toThrow(/negative/u);
  });
});
