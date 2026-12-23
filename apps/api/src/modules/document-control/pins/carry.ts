import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import * as repository from './pins.repository.js';
import { sameSheet, type SheetSizes } from './sheet-sizes.js';

export interface Published {
  readonly tenantId: string;
  readonly projectId: string;
  readonly drawingId: string;
  readonly revisionId: string;
  readonly userId: string;
}

/**
 * Gives every live pin of a drawing its place on the revision just published (R-33). Runs in the
 * publish transaction, as the originating company, which holds every revision of its drawing.
 */
export type CarryPins = (tx: TenantTransaction, published: Published) => Promise<void>;

export function carryPins(sizes: SheetSizes): CarryPins {
  return async (tx, { tenantId, projectId, drawingId, revisionId, userId }) => {
    const latest = (await repository.latestOfDrawing(tx, drawingId)).filter(
      ({ placement }) => placement.revisionId !== revisionId,
    );
    if (latest.length === 0) return;
    const next = await sizes.of(tx, revisionId);
    const before = new Map<string, Awaited<ReturnType<SheetSizes['of']>>>();
    for (const id of new Set(latest.map(({ placement }) => placement.revisionId))) {
      before.set(id, await sizes.of(tx, id));
    }
    await repository.addCarried(
      tx,
      latest.map(({ pin, placement }) => {
        const { pageNo, x, y } = placement;
        // A pin that waited for a person keeps waiting, whatever the sheets say.
        const carried =
          placement.status !== 'needs_review' &&
          sameSheet(before.get(placement.revisionId)?.get(pageNo), next.get(pageNo));
        return {
          tenantId,
          projectId,
          pinId: pin.id,
          revisionId,
          pageNo,
          x,
          y,
          status: carried ? ('carried' as const) : ('needs_review' as const),
          placedBy: userId,
        };
      }),
    );
  };
}
