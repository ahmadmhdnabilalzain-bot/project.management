import type { Milestone, SnapshotNode, SnapshotPoint } from '@pm/contracts';
import type { LeafAttributes } from '../progress-read.repository.js';
import type { LoadedProgress } from '../progress-read.service.js';
import type { ScopeCurve } from '../series/series-read.service.js';

/** The tree as sealed: every node with its figures, weights and who answers for it. */
export function snapshotNodes(
  loaded: LoadedProgress,
  attributes: ReadonlyMap<string, LeafAttributes>,
): SnapshotNode[] {
  const { view, nodes, weightBp, nanoByLeaf } = loaded;
  if (view === null) return [];
  const paths = new Map<string, string>();
  return [...view.tree.preorder].flatMap((id) => {
    const node = nodes.get(id);
    if (node === undefined) return [];
    // Preorder: the parent's path is there already. The root has no parent.
    const above = node.parentId === null ? undefined : paths.get(node.parentId);
    const path = above === undefined ? node.code : `${above}/${node.code}`;
    paths.set(id, path);
    const figures = view.figures(id);
    const leaf = attributes.get(id);
    const nano = nanoByLeaf.get(id);
    return [
      {
        wbsNodeId: id,
        parentId: node.parentId,
        path,
        code: node.code,
        nameEn: node.name,
        nameAr: node.nameAr,
        weightBp: weightBp.get(id) ?? null,
        nano: nano === undefined ? null : String(nano),
        method: leaf?.method ?? null,
        responsibleOrgId: leaf?.responsibleOrgId ?? null,
        plannedBp: figures.plannedBp,
        claimedBp: figures.claimedBp,
        certifiedBp: figures.certifiedBp,
      },
    ];
  });
}

export function snapshotPoints(curves: ReadonlyMap<string, ScopeCurve>): SnapshotPoint[] {
  return [...curves].flatMap(([scopeNodeId, curve]) =>
    curve.weeks.map(({ weekEnding, plannedBp, claimedBp, certifiedBp }) => ({
      scopeNodeId,
      weekEnding,
      plannedBp,
      claimedBp,
      certifiedBp,
    })),
  );
}

/**
 * The milestones as they stood on the data date (design §3.6): a certificate dated later is not
 * yet part of the period, and "overdue" is judged on that date, not on the day of the freeze.
 */
export function milestonesAt(milestones: readonly Milestone[], dataDate: string): Milestone[] {
  return milestones.map((item) =>
    item.certifiedDate !== null && item.certifiedDate <= dataDate
      ? item
      : {
          ...item,
          certifiedDate: null,
          status: item.plannedDate < dataDate ? 'overdue' : 'upcoming',
        },
  );
}
