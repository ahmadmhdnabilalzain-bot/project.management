import type { ResponsibilityResolver } from '../platform/responsibility/responsibility.port.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { holderAmbiguous, holderUnresolved } from './blocker.errors.js';
import type { BlockerRouting, BlockerViewer, RaiseBlocker } from './blocker.model.js';

export interface Holder {
  readonly blockingOrgId: string;
  readonly routing: BlockerRouting;
  /** The company the matrix would have named, when the raiser named another. */
  readonly suggestedOrgId?: string | undefined;
}

/**
 * Who holds the blocker (design `docs/design/responsibility-matrix.md` R-RM-1 to R-RM-4). The
 * raiser's choice always wins. Without one, the matrix must name exactly one company.
 */
export async function holderOf(
  resolver: ResponsibilityResolver,
  tx: TenantTransaction,
  { projectId }: BlockerViewer,
  { blockingOrgId, blockedOrgId, tradeId, wbsNodeId, locationId }: RaiseBlocker,
): Promise<Holder> {
  const manual = { source: 'manual' } as const;
  if (blockingOrgId !== undefined && tradeId === undefined && wbsNodeId === undefined) {
    return { blockingOrgId, routing: manual };
  }
  const { outcome, rows } = await resolver.resolve(tx, projectId, {
    kind: 'blocker_holder',
    tradeId,
    wbsNodeId,
    lbsNodeId: locationId,
  });
  const [best] = rows;
  if (blockingOrgId !== undefined) {
    const suggested = outcome === 'resolved' ? best?.responsibleOrgId : undefined;
    return {
      blockingOrgId,
      routing: manual,
      ...(suggested === blockingOrgId ? {} : { suggestedOrgId: suggested }),
    };
  }
  if (outcome === 'ambiguous') throw holderAmbiguous();
  // The one blocked cannot also hold the blocker, so such a row suggests nothing.
  if (best === undefined || best.responsibleOrgId === blockedOrgId) throw holderUnresolved();
  return { blockingOrgId: best.responsibleOrgId, routing: { source: 'matrix', rowId: best.id } };
}
