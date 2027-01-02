import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { scopeColumns, scopePolicies } from './purchasing.columns.js';
import { purchaseOrderLines } from './purchasing.schema.js';

/**
 * Which delivery line arrived for which order line (PU-7). It holds no quantity: the delivery log is
 * the one record of what arrived. Class PRV, so no other company learns which order a delivery
 * belongs to.
 */
export const purchaseReceiptLinks = pgTable(
  'purchase_receipt_link',
  {
    ...scopeColumns(),
    orderLineId: uuid('order_line_id').notNull(),
    /** A plain id: the delivery log's row is another module's and another table class. */
    deliveryLineId: uuid('delivery_line_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    createdBy: uuid('created_by').notNull(),
    /** A link taken back stays, with who took it back: the history of the receipt. */
    removedAt: timestamp('removed_at', { withTimezone: true }),
    removedBy: uuid('removed_by'),
  },
  (table) => [
    // A delivery line arrived once, so it counts against one order line at a time.
    uniqueIndex('purchase_receipt_link_once_uq')
      .on(table.tenantId, table.ownerOrgId, table.deliveryLineId)
      .where(sql`${table.removedAt} is null`),
    check(
      'purchase_receipt_link_removal_complete',
      sql`num_nonnulls(${table.removedAt}, ${table.removedBy}) in (0, 2)`,
    ),
    index('purchase_receipt_link_line_idx').on(table.tenantId, table.orderLineId),
    foreignKey({
      name: 'purchase_receipt_link_line_fk',
      columns: [table.tenantId, table.projectId, table.ownerOrgId, table.orderLineId],
      foreignColumns: [
        purchaseOrderLines.tenantId,
        purchaseOrderLines.projectId,
        purchaseOrderLines.ownerOrgId,
        purchaseOrderLines.id,
      ],
    }),
    ...scopePolicies(table),
  ],
).enableRLS();
