import {
  adherenceBand,
  adherenceBp,
  buildTree,
  PPM_FULL,
  reportedBp,
  rollUp,
  varianceBp,
  type NodeRollup,
  type WbsNodeInput,
  type WbsTree,
} from '@pm/progress';
import type { ProgressFigures } from '@pm/contracts';

export interface ViewNode extends WbsNodeInput {
  readonly name: string;
  readonly nameAr: string | null;
}

export interface ViewInput {
  readonly nodes: readonly ViewNode[];
  /** Effective weight of each weighted leaf, from the active weight set. */
  readonly nanoByLeaf: ReadonlyMap<string, bigint>;
  readonly claimedPpm: ReadonlyMap<string, number>;
  readonly certifiedPpm: ReadonlyMap<string, number>;
  /** Only the leaves the locked baseline has a plan for. */
  readonly plannedPpm: ReadonlyMap<string, number>;
  /**
   * Nodes with a planned value of their own, from a weekly curve. It takes the place of what the
   * leaves under them roll up to (design §3.7 rule 1).
   */
  readonly scopePlannedPpm?: ReadonlyMap<string, number>;
}

export interface ProgressView {
  readonly tree: WbsTree;
  figures(nodeId: string): ProgressFigures;
}

/** A node with no weight under it, or one whose figures the caller may not have. */
export const NO_FIGURES: ProgressFigures = {
  certifiedBp: null,
  claimedBp: null,
  plannedBp: null,
  svPoints: null,
  adherenceBp: null,
  band: null,
};

/**
 * The figures of every node (design §2.5, §2.6). Certified, claimed and planned roll up separately
 * with the same weights. A planned value is given only where every weighted leaf under the node has
 * a plan: a partial plan would understate it and hide a delay.
 */
export function progressView(input: ViewInput): ProgressView {
  const tree = buildTree(input.nodes);
  const isLiveLeaf = (id: string): boolean => tree.children.get(id)?.length === 0;
  const onLeaves = <T>(values: ReadonlyMap<string, T>): Map<string, T> =>
    new Map([...values].filter(([id]) => isLiveLeaf(id)));

  const nano = onLeaves(input.nanoByLeaf);
  const claimed = rollUp(tree, nano, onLeaves(input.claimedPpm)).byNode;
  const certified = rollUp(tree, nano, onLeaves(input.certifiedPpm)).byNode;
  const planned = rollUp(tree, nano, onLeaves(input.plannedPpm)).byNode;
  const covered = rollUp(
    tree,
    nano,
    new Map([...onLeaves(input.plannedPpm).keys()].map((id) => [id, PPM_FULL])),
  ).byNode;

  const fullyPlanned = (cover: NodeRollup): boolean => cover.num === cover.wsub * BigInt(PPM_FULL);

  return {
    tree,
    figures(nodeId) {
      const certifiedPpm = certified.get(nodeId)?.ppm;
      const claimedPpm = claimed.get(nodeId)?.ppm;
      if (certifiedPpm === null || certifiedPpm === undefined) return NO_FIGURES;
      if (claimedPpm === null || claimedPpm === undefined) return NO_FIGURES;
      const cover = covered.get(nodeId);
      const rolled =
        cover !== undefined && fullyPlanned(cover) ? (planned.get(nodeId)?.ppm ?? null) : null;
      const plannedPpm = input.scopePlannedPpm?.get(nodeId) ?? rolled;
      const base = { certifiedBp: reportedBp(certifiedPpm), claimedBp: reportedBp(claimedPpm) };
      if (plannedPpm === null) {
        return { ...base, plannedBp: null, svPoints: null, adherenceBp: null, band: null };
      }
      const svPoints = varianceBp(certifiedPpm, plannedPpm);
      return {
        ...base,
        plannedBp: reportedBp(plannedPpm),
        svPoints,
        adherenceBp: adherenceBp(certifiedPpm, plannedPpm),
        band: adherenceBand(svPoints),
      };
    },
  };
}

export interface Visibility {
  /** At least one leaf under the node may be seen, so the node is listed. */
  readonly shown: (nodeId: string) => boolean;
  /** Every leaf under the node may be seen, so its figures disclose nothing hidden. */
  readonly whole: (nodeId: string) => boolean;
}

/** Carries the caller's per-leaf visibility up the tree. */
export function visibilityOf(tree: WbsTree, visibleLeaves: ReadonlySet<string>): Visibility {
  const reach = new Map<string, { readonly leaves: number; readonly seen: number }>();
  for (const id of [...tree.preorder].reverse()) {
    const kids = tree.children.get(id) ?? [];
    let leaves = kids.length === 0 ? 1 : 0;
    let seen = kids.length === 0 && visibleLeaves.has(id) ? 1 : 0;
    for (const kid of kids) {
      leaves += reach.get(kid)?.leaves ?? 0;
      seen += reach.get(kid)?.seen ?? 0;
    }
    reach.set(id, { leaves, seen });
  }
  return {
    shown: (id) => (reach.get(id)?.seen ?? 0) > 0,
    whole: (id) => {
      const count = reach.get(id);
      return count !== undefined && count.seen === count.leaves;
    },
  };
}
