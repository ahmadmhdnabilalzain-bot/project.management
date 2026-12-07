import { describe, expect, it } from 'vitest';
import { NANO_TOTAL, computeEffectiveWeights } from './effective-weights.js';
import { buildTree, type WbsNodeInput } from './tree.js';
import { equalWeightSet } from './weights.js';

const sum = (values: Iterable<bigint>): bigint => [...values].reduce((a, b) => a + b, 0n);

describe('computeEffectiveWeights', () => {
  it('nano_weights_sum_to_exactly_one_billion for a root with one leaf', () => {
    const tree = buildTree([{ id: 'P', parentId: null, code: 'P', sortOrder: 0 }]);
    const { nanoByLeaf } = computeEffectiveWeights(tree, new Map());
    expect([...nanoByLeaf]).toEqual([['P', NANO_TOTAL]]);
  });

  it('gives a single child the whole weight', () => {
    const tree = buildTree([
      { id: 'P', parentId: null, code: 'P', sortOrder: 0 },
      { id: 'A', parentId: 'P', code: 'A', sortOrder: 0 },
    ]);
    const { nanoByLeaf } = computeEffectiveWeights(tree, new Map([['A', 10_000]]));
    expect(nanoByLeaf.get('A')).toBe(NANO_TOTAL);
  });

  /** Three levels of three equal siblings (weights 3334, 3333, 3333): 27 leaves. */
  function threeByThreeByThree(): WbsNodeInput[] {
    const nodes: WbsNodeInput[] = [{ id: 'P', parentId: null, code: 'P', sortOrder: 0 }];
    for (const a of [1, 2, 3]) {
      nodes.push({ id: `L${a}`, parentId: 'P', code: `L${a}`, sortOrder: a });
      for (const b of [1, 2, 3]) {
        nodes.push({ id: `L${a}${b}`, parentId: `L${a}`, code: `L${a}${b}`, sortOrder: b });
        for (const c of [1, 2, 3]) {
          nodes.push({
            id: `L${a}${b}${c}`,
            parentId: `L${a}${b}`,
            code: `L${a}${b}${c}`,
            sortOrder: c,
          });
        }
      }
    }
    return nodes;
  }

  it('hands the shortfall to the largest fractional parts', () => {
    // Expected values come from an independent exact computation with rational numbers: the
    // floors leave 13 nano short, the twelve leaves with fraction .926 win 12 of them, and the
    // thirteenth goes to L111 (fraction .704) ahead of the three leaves at .148.
    const tree = buildTree(threeByThreeByThree());
    const { nanoByLeaf, warnings } = computeEffectiveWeights(tree, equalWeightSet(tree));
    expect(sum(nanoByLeaf.values())).toBe(NANO_TOTAL);
    expect(warnings).toEqual([]);
    expect(nanoByLeaf.size).toBe(27);
    expect(nanoByLeaf.get('L111')).toBe(37_059_264n);
    expect(nanoByLeaf.get('L122')).toBe(37_037_036n);
    expect(nanoByLeaf.get('L112')).toBe(37_048_148n);
    expect(nanoByLeaf.get('L121')).toBe(37_048_148n);
  });

  it('flags a leaf whose weight rounds to zero nano and counts it for nothing', () => {
    // u is 1 bp of 1 bp of 1 bp of the project: 0.001 nano. v is 9.999 nano and takes the
    // single nano the floors leave over, because its fraction (.999) is the largest.
    const tree = buildTree([
      { id: 'P', parentId: null, code: 'P', sortOrder: 0 },
      { id: 'X', parentId: 'P', code: 'X', sortOrder: 0 },
      { id: 'Y', parentId: 'P', code: 'Y', sortOrder: 1 },
      { id: 'X2', parentId: 'X', code: 'X2', sortOrder: 0 },
      { id: 'Y2', parentId: 'X', code: 'Y2', sortOrder: 1 },
      { id: 'u', parentId: 'X2', code: 'U', sortOrder: 0 },
      { id: 'v', parentId: 'X2', code: 'V', sortOrder: 1 },
    ]);
    const weights = new Map([
      ['X', 1],
      ['Y', 9999],
      ['X2', 1],
      ['Y2', 9999],
      ['u', 1],
      ['v', 9999],
    ]);
    const { nanoByLeaf, warnings } = computeEffectiveWeights(tree, weights);
    expect(sum(nanoByLeaf.values())).toBe(NANO_TOTAL);
    expect(nanoByLeaf.get('u')).toBe(0n);
    expect(nanoByLeaf.get('v')).toBe(10n);
    expect(nanoByLeaf.get('Y')).toBe(999_900_000n);
    expect(warnings).toEqual([{ code: 'PROGRESS_WEIGHT_NEGLIGIBLE', context: { nodeId: 'u' } }]);
  });

  it('handles a deep tree without exhausting the stack', () => {
    const nodes: WbsNodeInput[] = [{ id: 'n0', parentId: null, code: 'N0', sortOrder: 0 }];
    for (let level = 1; level <= 2000; level += 1) {
      nodes.push({ id: `n${level}`, parentId: `n${level - 1}`, code: `N${level}`, sortOrder: 0 });
    }
    const tree = buildTree(nodes);
    const weights = new Map(nodes.slice(1).map((node) => [node.id, 10_000]));
    expect(computeEffectiveWeights(tree, weights).nanoByLeaf.get('n2000')).toBe(NANO_TOTAL);
  });

  it('refuses invalid weights before computing anything', () => {
    const tree = buildTree([
      { id: 'P', parentId: null, code: 'P', sortOrder: 0 },
      { id: 'A', parentId: 'P', code: 'A', sortOrder: 0 },
    ]);
    expect(() => computeEffectiveWeights(tree, new Map([['A', 9000]]))).toThrow(
      expect.objectContaining({ code: 'PROGRESS_WEIGHT_SUM_INVALID' }) as Error,
    );
  });
});
