import { inputInvalid } from './errors.js';
import { assertIntInRange, roundHalfUpDiv } from './int.js';
import { PPM_FULL } from './leaf-methods.js';
import { reportedBp } from './reporting.js';
import { isLeaf, type WbsTree } from './tree.js';

export interface NodeRollup {
  /** `Σ nano(L) × ppm(L)` over the weighted leaves under the node. Exact and linear. */
  readonly num: bigint;
  /** `Σ nano(L)` over the weighted leaves under the node. */
  readonly wsub: bigint;
  /** `null` when no weighted leaf sits under the node ("n/a"). */
  readonly ppm: number | null;
  readonly reportedBp: number | null;
}

export interface RollUpResult {
  readonly byNode: ReadonlyMap<string, NodeRollup>;
  /** Leaves without a weight in the active set. They count for nothing (design §2.2). */
  readonly excludedLeafIds: readonly string[];
}

function assertLeafKeys(tree: WbsTree, keys: Iterable<string>, label: string): void {
  for (const id of keys) {
    if (!tree.nodes.has(id) || !isLeaf(tree, id)) {
      throw inputInvalid(label, `names a node that is not a leaf of the tree: ${id}`);
    }
  }
}

/**
 * Rolls leaf values up the tree (design §2.5). Each node is `roundHalfUpDiv(num, wsub)` of the
 * exact numerator, once: no rounded value ever feeds its parent. A weighted leaf with no entry
 * is 0 (R-13). Run it twice with the same weights for claimed and certified values; the two
 * layers never mix.
 */
export function rollUp(
  tree: WbsTree,
  nanoByLeaf: ReadonlyMap<string, bigint>,
  ppmByLeaf: ReadonlyMap<string, number>,
): RollUpResult {
  assertLeafKeys(tree, nanoByLeaf.keys(), 'nanoByLeaf');
  assertLeafKeys(tree, ppmByLeaf.keys(), 'ppmByLeaf');
  for (const [id, ppm] of ppmByLeaf) assertIntInRange(ppm, `ppm of ${id}`, 0, PPM_FULL);
  for (const [id, nano] of nanoByLeaf) {
    if (nano < 0n) throw inputInvalid('nanoByLeaf', `weight of ${id} must not be negative`);
  }

  const num = new Map<string, bigint>();
  const wsub = new Map<string, bigint>();
  const excludedLeafIds: string[] = [];
  for (let i = tree.preorder.length - 1; i >= 0; i -= 1) {
    const id = tree.preorder[i];
    if (id === undefined) continue;
    if (isLeaf(tree, id)) {
      const nano = nanoByLeaf.get(id);
      if (nano === undefined) excludedLeafIds.push(id);
      num.set(id, (nano ?? 0n) * BigInt(ppmByLeaf.get(id) ?? 0));
      wsub.set(id, nano ?? 0n);
      continue;
    }
    let numSum = 0n;
    let wsubSum = 0n;
    for (const kidId of tree.children.get(id) ?? []) {
      numSum += num.get(kidId) ?? 0n;
      wsubSum += wsub.get(kidId) ?? 0n;
    }
    num.set(id, numSum);
    wsub.set(id, wsubSum);
  }

  const byNode = new Map<string, NodeRollup>();
  for (const id of tree.preorder) {
    const numerator = num.get(id) ?? 0n;
    const denominator = wsub.get(id) ?? 0n;
    const ppm = denominator === 0n ? null : Number(roundHalfUpDiv(numerator, denominator));
    byNode.set(id, {
      num: numerator,
      wsub: denominator,
      ppm,
      reportedBp: ppm === null ? null : reportedBp(ppm),
    });
  }
  return { byNode, excludedLeafIds: excludedLeafIds.reverse() };
}
