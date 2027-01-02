import { and, asc, eq, getTableColumns } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { purchaseOrderLines as lines } from './purchasing.schema.js';
import { purchaseReceiptLinks as links } from './receipt.schema.js';

export class ReceiptRepository {
  /** The links of one order, oldest first, each with the order line it counts against. */
  ofOrder(tx: TenantTransaction, orderId: string) {
    return tx
      .select({ ...getTableColumns(links), lineNo: lines.lineNo })
      .from(links)
      .innerJoin(lines, eq(lines.id, links.orderLineId))
      .where(eq(lines.orderId, orderId))
      .orderBy(asc(links.createdAt), asc(links.id));
  }

  async insert(tx: TenantTransaction, values: typeof links.$inferInsert): Promise<void> {
    await tx.insert(links).values(values);
  }

  async remove(tx: TenantTransaction, orderLineId: string, deliveryLineId: string): Promise<void> {
    await tx
      .delete(links)
      .where(and(eq(links.orderLineId, orderLineId), eq(links.deliveryLineId, deliveryLineId)));
  }
}
