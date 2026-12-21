import { ProgressError, inputInvalid } from './errors.js';
import { assertInt } from './int.js';
import { type WbsTree, requireNode } from './tree.js';

/** Sibling weights sum to exactly this many basis points (design DD-2). */
export const SIBLING_WEIGHT_TOTAL_BP = 10_000;

/** Weight in basis points among siblings, for every non-root node. */
export type WeightMap = ReadonlyMap<string, number>;

export interface WeightIssue {
  readonly code:
    'PROGRESS_WEIGHT_INCOMPLETE' | 'PROGRESS_WEIGHT_NOT_POSITIVE' | 'PROGRESS_WEIGHT_SUM_INVALID';
  readonly parentId: string;
  readonly parentCode: string;
  readonly actualSum: number | null;
  readonly missingCodes: readonly string[];
}

/**
 * Largest-remainder split of `total` in proportion to `raw` (design §2.2). Each share is the floor
 * of its exact quota, and the leftover units go one each to the largest fractional parts, ties to
 * the earlier index. Multiplying every `raw` by the same factor gives the same answer.
 */
export function distributeLargestRemainder(
  raw: readonly number[],
  total: number = SIBLING_WEIGHT_TOTAL_BP,
): number[] {
  assertInt(total, 'total');
  if (raw.length === 0) throw inputInvalid('raw', 'must not be empty');
  raw.forEach((value, i) => {
    assertInt(value, `raw[${i}]`);
    if (value < 0) throw inputInvalid(`raw[${i}]`, 'must not be negative');
  });
  const sum = raw.reduce((acc, value) => acc + BigInt(value), 0n);
  if (sum === 0n) throw inputInvalid('raw', 'must have a positive sum');

  const bigTotal = BigInt(total);
  const shares = raw.map((value, index) => {
    const exact = BigInt(value) * bigTotal;
    return { index, floor: exact / sum, remainder: exact % sum };
  });
  const leftover = Number(bigTotal - shares.reduce((acc, share) => acc + share.floor, 0n));
  const byRemainder = [...shares].sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
  );
  const bonus = new Set(byRemainder.slice(0, leftover).map((share) => share.index));
  return shares.map((share) => Number(share.floor) + (bonus.has(share.index) ? 1 : 0));
}

/** `equal` weights for `count` siblings: `[3334, 3333, 3333]` for 3 (WE-5). */
export function equalWeightsBp(count: number): number[] {
  assertInt(count, 'count');
  if (count < 1 || count > SIBLING_WEIGHT_TOTAL_BP) {
    throw inputInvalid('count', `must be between 1 and ${SIBLING_WEIGHT_TOTAL_BP}`);
  }
  return distributeLargestRemainder(new Array<number>(count).fill(1));
}

/** The `equal` weight set for a whole tree. Siblings are in `(sortOrder, code)` order. */
export function equalWeightSet(tree: WbsTree): Map<string, number> {
  const weights = new Map<string, number>();
  for (const parentId of tree.preorder) {
    const kids = tree.children.get(parentId) ?? [];
    if (kids.length === 0) continue;
    equalWeightsBp(kids.length).forEach((bp, i) => {
      const kidId = kids[i];
      if (kidId !== undefined) weights.set(kidId, bp);
    });
  }
  return weights;
}

function assertKnownWeightKeys(tree: WbsTree, weights: WeightMap): void {
  for (const [id, bp] of weights) {
    requireNode(tree, id);
    if (id === tree.rootId) throw inputInvalid('weights', 'must not carry a weight for the root');
    assertInt(bp, `weight of ${id}`);
  }
}

function issuesForGroup(tree: WbsTree, weights: WeightMap, parentId: string): WeightIssue[] {
  const kids = tree.children.get(parentId) ?? [];
  const parentCode = requireNode(tree, parentId).code;
  const base = { parentId, parentCode, actualSum: null, missingCodes: [] as string[] };
  const missing = kids.filter((id) => !weights.has(id)).map((id) => requireNode(tree, id).code);
  if (missing.length > 0) {
    return [{ ...base, code: 'PROGRESS_WEIGHT_INCOMPLETE', missingCodes: missing }];
  }
  const values = kids.map((id) => weights.get(id) ?? 0);
  const sum = values.reduce((acc, bp) => acc + bp, 0);
  const issues: WeightIssue[] = [];
  if (values.some((bp) => bp < 1 || bp > SIBLING_WEIGHT_TOTAL_BP)) {
    issues.push({ ...base, code: 'PROGRESS_WEIGHT_NOT_POSITIVE', actualSum: sum });
  }
  if (sum !== SIBLING_WEIGHT_TOTAL_BP) {
    issues.push({ ...base, code: 'PROGRESS_WEIGHT_SUM_INVALID', actualSum: sum });
  }
  return issues;
}

/**
 * Every activation check of design §2.2 over the whole tree, in tree order. An empty result means
 * the set may be activated. A weight that is not an integer, or a weight for an unknown node, is
 * a caller bug and throws instead.
 */
export function validateWeights(tree: WbsTree, weights: WeightMap): WeightIssue[] {
  assertKnownWeightKeys(tree, weights);
  return tree.preorder.flatMap((id) =>
    (tree.children.get(id) ?? []).length === 0 ? [] : issuesForGroup(tree, weights, id),
  );
}

export function assertWeightsValid(tree: WbsTree, weights: WeightMap): void {
  const [first] = validateWeights(tree, weights);
  if (first === undefined) return;
  throw new ProgressError(first.code, `sibling weights under ${first.parentCode} are not valid`, {
    parentCode: first.parentCode,
    actualSum: first.actualSum,
    missingCodes: first.missingCodes.join(','),
  });
}
