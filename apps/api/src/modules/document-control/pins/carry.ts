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

export interface Shared {
  readonly tenantId: string;
  readonly projectId: string;
  readonly orgId: string;
  readonly drawingId: string;
  readonly revisionId: string;
  readonly userId: string;
  /** The revision's row version after this share: it moves each time, so does the event's. */
  readonly version: number;
}

/** What the register tells the pins, inside its own transaction. */
export interface PinHooks {
  /** A revision's file is fixed: its sheets can be measured. */
  shared(tx: TenantTransaction, shared: Shared): Promise<void>;
  published: CarryPins;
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

/**
 * After sheets were measured: a pin that waited only because a size was unknown is carried. It
 * stays waiting where the sizes differ, where a person has answered, and where the place before it
 * was itself waiting.
 */
export async function settleCarried(
  tx: TenantTransaction,
  sizes: SheetSizes,
  drawingId: string,
): Promise<void> {
  const rows = await repository.allOfDrawing(tx, drawingId);
  for (const [at, { placement }] of rows.entries()) {
    const newest = rows[at - 1]?.placement.pinId !== placement.pinId;
    const before = rows[at + 1]?.placement;
    if (!newest || placement.status !== 'needs_review') continue;
    if (before?.pinId !== placement.pinId || before.status === 'needs_review') continue;
    const was = (await sizes.of(tx, before.revisionId)).get(before.pageNo);
    const is = (await sizes.of(tx, placement.revisionId)).get(placement.pageNo);
    if (before.pageNo === placement.pageNo && sameSheet(was, is)) {
      await repository.markCarried(tx, placement);
    }
  }
}
