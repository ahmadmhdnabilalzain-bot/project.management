import { and, eq, inArray } from 'drizzle-orm';
import { deliveries, deliveryLines } from '../../platform/database/schema/index.js';
import type { DeliveredLineSource } from '../../platform/delivery-lines/delivery-lines.js';

/**
 * The delivery log's answer to the delivered-lines port. The tables are class WSH, so the owner is
 * named in the query: row security alone would show every company's deliveries.
 */
export const deliveredLineSource: DeliveredLineSource = {
  own(tx, { projectId, ownerOrgId }, ids) {
    return tx
      .select({
        id: deliveryLines.id,
        deliveryRef: deliveries.ref,
        uom: deliveryLines.uom,
        receivedQty: deliveryLines.receivedQty,
        state: deliveryLines.state,
      })
      .from(deliveryLines)
      .innerJoin(deliveries, eq(deliveries.id, deliveryLines.deliveryId))
      .where(
        and(
          inArray(deliveryLines.id, [...ids]),
          eq(deliveries.projectId, projectId),
          eq(deliveries.ownerOrgId, ownerOrgId),
        ),
      );
  },
};
