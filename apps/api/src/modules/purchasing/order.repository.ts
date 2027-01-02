import { and, asc, eq, getTableColumns, inArray } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { exactInstant, type InstantPosition } from '../../platform/http/cursor/instant-position.js';
import { newestFirst, olderThan } from './purchasing.paging.js';
import {
  purchaseOrderLines as lines,
  purchaseOrders as orders,
  purchaseOrderWaivers as waivers,
  purchaseRequisitionLines as requisitionLines,
  purchaseRequisitions as requisitions,
} from './purchasing.schema.js';

export type OrderRow = typeof orders.$inferSelect;

export class OrderRepository {
  list(tx: TenantTransaction, limit: number, after: InstantPosition | undefined) {
    return tx
      .select({ ...getTableColumns(orders), at: exactInstant(orders.createdAt) })
      .from(orders)
      .where(olderThan(orders.createdAt, orders.id, after))
      .orderBy(...newestFirst(orders.createdAt, orders.id))
      .limit(limit);
  }

  async find(tx: TenantTransaction, id: string): Promise<OrderRow | undefined> {
    const [row] = await tx.select().from(orders).where(eq(orders.id, id));
    return row;
  }

  lines(tx: TenantTransaction, orderId: string) {
    return tx
      .select({
        ...getTableColumns(lines),
        description: requisitionLines.description,
        unit: requisitionLines.unit,
      })
      .from(lines)
      .innerJoin(requisitionLines, eq(requisitionLines.id, lines.requisitionLineId))
      .where(eq(lines.orderId, orderId))
      .orderBy(asc(lines.lineNo));
  }

  waivers(tx: TenantTransaction, orderId: string) {
    return tx
      .select()
      .from(waivers)
      .where(eq(waivers.orderId, orderId))
      .orderBy(asc(waivers.waivedAt), asc(waivers.id));
  }

  /** What decides the material hold of each line of these orders. */
  gates(tx: TenantTransaction, orderIds: readonly string[]) {
    return tx
      .select({
        orderId: lines.orderId,
        submittalId: lines.submittalId,
        needsMaterialApproval: lines.needsMaterialApproval,
      })
      .from(lines)
      .where(inArray(lines.orderId, [...orderIds]));
  }

  async waive(
    tx: TenantTransaction,
    at: { readonly orderId: string; readonly lineNo: number },
    waiver: { readonly waivedBy: string; readonly waivedAt: Date; readonly waiverReason: string },
  ): Promise<void> {
    await tx
      .update(lines)
      .set({ needsMaterialApproval: false, ...waiver })
      .where(and(eq(lines.orderId, at.orderId), eq(lines.lineNo, at.lineNo)));
  }

  async insert(tx: TenantTransaction, values: typeof orders.$inferInsert): Promise<OrderRow> {
    const [row] = await tx.insert(orders).values(values).returning();
    if (row === undefined) throw new Error('An order insert returned no row.');
    return row;
  }

  /** Only while the header is a draft: the database refuses it at any other time. */
  async replaceLines(
    tx: TenantTransaction,
    orderId: string,
    values: readonly (typeof lines.$inferInsert)[],
  ): Promise<void> {
    await tx.delete(lines).where(eq(lines.orderId, orderId));
    // The requisitions are locked first, in one order, so that two orders taking from the same
    // ones wait for each other instead of deadlocking.
    await tx
      .select({ id: requisitions.id })
      .from(requisitions)
      .where(
        inArray(
          requisitions.id,
          tx
            .select({ id: requisitionLines.requisitionId })
            .from(requisitionLines)
            .where(
              inArray(
                requisitionLines.id,
                values.map((value) => value.requisitionLineId),
              ),
            ),
        ),
      )
      .orderBy(asc(requisitions.id))
      .for('update');
    await tx.insert(lines).values([...values]);
  }

  /** `undefined`: someone changed the row since `rowVersion` was read. */
  async update(
    tx: TenantTransaction,
    id: string,
    rowVersion: number,
    changes: Partial<typeof orders.$inferInsert>,
  ): Promise<OrderRow | undefined> {
    const [row] = await tx
      .update(orders)
      .set(changes)
      .where(and(eq(orders.id, id), eq(orders.rowVersion, rowVersion)))
      .returning();
    return row;
  }
}
