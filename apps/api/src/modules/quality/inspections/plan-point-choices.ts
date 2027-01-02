/** The plan points a new request may name, as the form offers them (ITP-2). */
import { INSPECTION_LIMITS, type InspectionChoices } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { HoldPointRepository } from './hold-point.repository.js';

type PlanPoint = InspectionChoices['planPoints'][number];

interface TreeNode {
  readonly node: { readonly id: string };
  readonly path: string;
  readonly isNamable: boolean;
}

/** What `create` accepts as a plan point: own plans in use, within the caller's trades. */
export async function usablePlanPoints(
  holdPoints: HoldPointRepository,
  tx: TenantTransaction,
  at: {
    readonly projectId: string;
    readonly ownerOrgId: string;
    readonly raisable: { readonly disciplines: readonly string[]; readonly anyDiscipline: boolean };
    readonly tree: readonly TreeNode[];
  },
): Promise<PlanPoint[]> {
  const { projectId, ownerOrgId, raisable } = at;
  const points = await holdPoints.usable(
    tx,
    { projectId, ownerOrgId, trades: raisable.anyDiscipline ? null : raisable.disciplines },
    INSPECTION_LIMITS.choices,
  );
  // A plan may stand on the project's own root, which no request names.
  const pathOf = new Map(at.tree.map(({ node, path }) => [node.id, path]));
  return points.map(({ wbsNodeId, pointType, ...point }) => {
    const plan = pathOf.get(wbsNodeId);
    const covered = at.tree.filter(
      ({ path, isNamable }) =>
        isNamable && plan !== undefined && (path === plan || path.startsWith(`${plan}/`)),
    );
    return {
      ...point,
      pointType: pointType as PlanPoint['pointType'],
      workPackageIds: covered.map(({ node }) => node.id),
    };
  });
}
