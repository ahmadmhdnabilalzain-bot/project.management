import { type ProgressWarning } from './errors.js';
import { type WbsTree, isLeaf } from './tree.js';
import { type WeightMap, assertWeightsValid } from './weights.js';

/** One whole project, in nano-fractions (design §2.1). */
export const NANO_TOTAL = 1_000_000_000n;
const BP_DENOMINATOR = 10_000n;

export interface EffectiveWeights {
  /** Effective weight of every leaf. The values sum to exactly {@link NANO_TOTAL}. */
  readonly nanoByLeaf: ReadonlyMap<string, bigint>;
  readonly warnings: readonly ProgressWarning[];
}

interface LeafShare {
  readonly id: string;
  readonly order: number;
  readonly floor: bigint;
  readonly remainder: bigint;
  readonly denominator: bigint;
}

/** Product of the path weights as an exact fraction: numerator over `10000^depth`. */
function leafShares(tree: WbsTree, weights: WeightMap): LeafShare[] {
  const numerator = new Map<string, bigint>([[tree.rootId, 1n]]);
  const denominators = new Map<number, bigint>();
  const shares: LeafShare[] = [];
  for (const id of tree.preorder) {
    const own = numerator.get(id) ?? 1n;
    for (const kidId of tree.children.get(id) ?? []) {
      numerator.set(kidId, own * BigInt(weights.get(kidId) ?? 0));
    }
    if (!isLeaf(tree, id)) continue;
    const depth = tree.depth.get(id) ?? 0;
    const denominator = denominators.get(depth) ?? BP_DENOMINATOR ** BigInt(depth);
    denominators.set(depth, denominator);
    const exact = own * NANO_TOTAL;
    shares.push({
      id,
      order: shares.length,
      floor: exact / denominator,
      remainder: exact % denominator,
      denominator,
    });
  }
  return shares;
}

/** `remainder / denominator` compared exactly across leaves of different depth. */
function byFractionDescending(a: LeafShare, b: LeafShare): number {
  const left = a.remainder * b.denominator;
  const right = b.remainder * a.denominator;
  if (left === right) return a.order - b.order;
  return left > right ? -1 : 1;
}

/**
 * Effective leaf weights (design §2.2). The exact weight of a leaf is the product of the sibling
 * weights on its path. Each is floored to nano-fractions, then the shortfall is handed out one
 * nano at a time to the largest fractional parts, ties to the earlier leaf in tree order, so the
 * total is exactly one billion. Validates the weights first.
 */
export function computeEffectiveWeights(tree: WbsTree, weights: WeightMap): EffectiveWeights {
  assertWeightsValid(tree, weights);
  const shares = leafShares(tree, weights);
  const shortfall = NANO_TOTAL - shares.reduce((acc, share) => acc + share.floor, 0n);
  const winners = new Set(
    [...shares]
      .sort(byFractionDescending)
      .slice(0, Number(shortfall))
      .map((share) => share.id),
  );

  const nanoByLeaf = new Map<string, bigint>();
  const warnings: ProgressWarning[] = [];
  for (const share of shares) {
    const nano = share.floor + (winners.has(share.id) ? 1n : 0n);
    nanoByLeaf.set(share.id, nano);
    if (nano === 0n) {
      warnings.push({ code: 'PROGRESS_WEIGHT_NEGLIGIBLE', context: { nodeId: share.id } });
    }
  }
  return { nanoByLeaf, warnings };
}
