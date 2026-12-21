import { describe, expect, it } from 'vitest';
import { ProgressError } from './errors.js';
import { buildTree, type WbsNodeInput } from './tree.js';
import {
  assertWeightsValid,
  distributeLargestRemainder,
  equalWeightSet,
  equalWeightsBp,
  validateWeights,
} from './weights.js';

function flat(count: number): WbsNodeInput[] {
  return [
    { id: 'P', parentId: null, code: 'P', sortOrder: 0 },
    ...Array.from({ length: count }, (_, i) => ({
      id: `C${i}`,
      parentId: 'P',
      code: `C${i}`,
      sortOrder: i,
    })),
  ];
}

describe('equalWeightsBp', () => {
  it('splits by largest remainder and always sums to 10,000', () => {
    for (let count = 1; count <= 200; count += 1) {
      const shares = equalWeightsBp(count);
      expect(shares).toHaveLength(count);
      expect(shares.reduce((a, b) => a + b, 0)).toBe(10_000);
      expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(1);
    }
  });

  it('gives a single child the whole 10,000', () => {
    expect(equalWeightsBp(1)).toEqual([10_000]);
  });

  it('refuses counts that cannot give every sibling one basis point', () => {
    expect(() => equalWeightsBp(0)).toThrow(ProgressError);
    expect(() => equalWeightsBp(10_001)).toThrow(ProgressError);
    expect(() => equalWeightsBp(2.5)).toThrow(ProgressError);
  });
});

describe('distributeLargestRemainder', () => {
  it('normalises a draft proportionally', () => {
    expect(distributeLargestRemainder([1, 1, 1])).toEqual([3334, 3333, 3333]);
    expect(distributeLargestRemainder([3, 1])).toEqual([7500, 2500]);
    expect(distributeLargestRemainder([0, 5])).toEqual([0, 10_000]);
  });

  it('scaling_every_weight_by_the_same_factor_changes_nothing', () => {
    const draft = [7, 13, 29, 51];
    expect(distributeLargestRemainder(draft.map((w) => w * 1000))).toEqual(
      distributeLargestRemainder(draft),
    );
  });

  it('breaks fractional ties toward the earlier index', () => {
    expect(distributeLargestRemainder([1, 1, 1, 1, 1, 1, 1])).toEqual(equalWeightsBp(7));
  });

  it('rejects empty, negative, all-zero and non-integer input', () => {
    expect(() => distributeLargestRemainder([])).toThrow(ProgressError);
    expect(() => distributeLargestRemainder([-1, 2])).toThrow(ProgressError);
    expect(() => distributeLargestRemainder([0, 0])).toThrow(ProgressError);
    expect(() => distributeLargestRemainder([0.5, 1])).toThrow(ProgressError);
  });
});

describe('validateWeights', () => {
  const tree = buildTree(flat(3));

  it('accepts a set that sums to 10,000', () => {
    expect(validateWeights(tree, equalWeightSet(tree))).toEqual([]);
  });

  it('sibling_weights_must_sum_to_10000', () => {
    const weights = new Map([
      ['C0', 5000],
      ['C1', 3000],
      ['C2', 1999],
    ]);
    expect(validateWeights(tree, weights)).toMatchObject([
      { code: 'PROGRESS_WEIGHT_SUM_INVALID', parentCode: 'P', actualSum: 9999 },
    ]);
  });

  it('reports a missing sibling weight as incomplete and names the code', () => {
    const weights = new Map([
      ['C0', 5000],
      ['C1', 5000],
    ]);
    expect(validateWeights(tree, weights)).toMatchObject([
      { code: 'PROGRESS_WEIGHT_INCOMPLETE', missingCodes: ['C2'] },
    ]);
  });

  it('refuses weights outside 1 to 10,000, including zero', () => {
    const weights = new Map([
      ['C0', 10_000],
      ['C1', 0],
      ['C2', 0],
    ]);
    expect(validateWeights(tree, weights).map((issue) => issue.code)).toEqual([
      'PROGRESS_WEIGHT_NOT_POSITIVE',
    ]);
    const over = new Map([
      ['C0', 10_001],
      ['C1', 1],
      ['C2', 1],
    ]);
    expect(validateWeights(tree, over).map((issue) => issue.code)).toContain(
      'PROGRESS_WEIGHT_NOT_POSITIVE',
    );
  });

  it('checks every parent in a deeper tree and names the failing one', () => {
    const deep = buildTree([
      { id: 'P', parentId: null, code: 'P', sortOrder: 0 },
      { id: 'A', parentId: 'P', code: 'A', sortOrder: 0 },
      { id: 'A1', parentId: 'A', code: 'A1', sortOrder: 0 },
      { id: 'A2', parentId: 'A', code: 'A2', sortOrder: 1 },
    ]);
    const weights = new Map([
      ['A', 10_000],
      ['A1', 9000],
      ['A2', 900],
    ]);
    expect(validateWeights(deep, weights)).toMatchObject([
      { code: 'PROGRESS_WEIGHT_SUM_INVALID', parentCode: 'A', actualSum: 9900 },
    ]);
  });

  it('treats a float, an unknown id and a root weight as caller bugs', () => {
    expect(() => validateWeights(tree, new Map([['C0', 0.5]]))).toThrow(ProgressError);
    expect(() => validateWeights(tree, new Map([['NOPE', 1]]))).toThrow(ProgressError);
    expect(() => validateWeights(tree, new Map([['P', 10_000]]))).toThrow(ProgressError);
  });

  it('assertWeightsValid throws the first issue with its context', () => {
    const weights = new Map([
      ['C0', 5000],
      ['C1', 3000],
      ['C2', 1999],
    ]);
    expect(() => {
      assertWeightsValid(tree, weights);
    }).toThrow(
      expect.objectContaining({
        code: 'PROGRESS_WEIGHT_SUM_INVALID',
        context: expect.objectContaining({ parentCode: 'P', actualSum: 9999 }) as unknown,
      }) as Error,
    );
    expect(() => {
      assertWeightsValid(tree, equalWeightSet(tree));
    }).not.toThrow();
  });
});
