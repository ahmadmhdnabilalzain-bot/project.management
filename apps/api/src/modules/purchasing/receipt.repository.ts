import { and, asc, eq, getTableColumns, isNull } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { purchaseOrderLines as lines } from './purchasing.schema.js';
import { purchaseReceiptLinks as links } from './receipt.schema.js';

export class ReceiptRepository {
  /** The standing links of one order, oldest first, each with the order line it counts against. */
  ofOrder(tx: TenantTransaction, orderId: string) {
    return tx
      .select({ ...getTableColumns(links), lineNo: lines.lineNo })
      .from(links)
      .innerJoin(lines, eq(lines.id, links.orderLineId))
      .where(and(eq(lines.orderId, orderId), isNull(links.removedAt)))
      .orderBy(asc(links.createdAt), asc(links.id));
  }

  async insert(tx: TenantTransaction, values: typeof links.$inferInsert): Promise<void> {
    await tx.insert(links).values(values);
  }

  /** The row stays as history; the delivery line is free to be linked again. */
  async remove(
    tx: TenantTransaction,
    id: string,
    removal: { readonly removedBy: string; readonly removedAt: Date },
  ): Promise<void> {
    await tx.update(links).set(removal).where(eq(links.id, id));
  }
}
