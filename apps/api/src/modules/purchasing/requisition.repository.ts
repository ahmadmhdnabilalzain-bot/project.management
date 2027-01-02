import { and, asc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { exactInstant, type InstantPosition } from '../../platform/http/cursor/instant-position.js';
import { newestFirst, olderThan } from './purchasing.paging.js';
import {
  purchaseOrderLines as orderLines,
  purchaseOrders as orders,
  purchaseRequisitionLines as lines,
  purchaseRequisitions as requisitions,
} from './purchasing.schema.js';

export type RequisitionRow = typeof requisitions.$inferSelect;

export class RequisitionRepository {
  list(tx: TenantTransaction, limit: number, after: InstantPosition | undefined) {
    return tx
      .select({ ...getTableColumns(requisitions), at: exactInstant(requisitions.createdAt) })
      .from(requisitions)
      .where(olderThan(requisitions.createdAt, requisitions.id, after))
      .orderBy(...newestFirst(requisitions.createdAt, requisitions.id))
      .limit(limit);
  }

  async find(tx: TenantTransaction, id: string): Promise<RequisitionRow | undefined> {
    const [row] = await tx.select().from(requisitions).where(eq(requisitions.id, id));
    return row;
  }

  /** The lines, each with what live orders already take of it. */
  lines(tx: TenantTransaction, requisitionId: string) {
    return tx
      .select({
        ...getTableColumns(lines),
        ordered: sql<string>`coalesce((
          select sum(taken.quantity) from ${orderLines} taken
            join ${orders} header on header.id = taken.order_id
           where taken.requisition_line_id = ${lines}.id and header.status <> 'cancelled'
        ), 0)::numeric(18,3)::text`,
      })
      .from(lines)
      .where(eq(lines.requisitionId, requisitionId))
      .orderBy(asc(lines.lineNo));
  }

  /**
   * Locks, in one order, every requisition an order takes from. What is counted afterwards is read
   * behind any other order of theirs that is being issued or cancelled.
   */
  lockTakenBy(tx: TenantTransaction, orderId: string): Promise<RequisitionRow[]> {
    const taken = tx
      .select({ id: lines.requisitionId })
      .from(lines)
      .innerJoin(orderLines, eq(orderLines.requisitionLineId, lines.id))
      .where(eq(orderLines.orderId, orderId));
    return tx
      .select()
      .from(requisitions)
      .where(inArray(requisitions.id, taken))
      .orderBy(asc(requisitions.id))
      .for('update');
  }

  /** Whether issued and closed orders take every line in full. */
  async isWhollyOrdered(tx: TenantTransaction, requisitionId: string): Promise<boolean> {
    const short = await tx
      .select({ id: lines.id })
      .from(lines)
      .where(
        and(
          eq(lines.requisitionId, requisitionId),
          sql`${lines.quantity} > coalesce((
            select sum(taken.quantity) from ${orderLines} taken
              join ${orders} header on header.id = taken.order_id
             where taken.requisition_line_id = ${lines}.id
               and header.status in ('issued', 'closed')
          ), 0)`,
        ),
      )
      .limit(1);
    return short.length === 0;
  }

  async insert(
    tx: TenantTransaction,
    values: typeof requisitions.$inferInsert,
  ): Promise<RequisitionRow> {
    const [row] = await tx.insert(requisitions).values(values).returning();
    if (row === undefined) throw new Error('A requisition insert returned no row.');
    return row;
  }

  /** Only while the header is a draft: the database refuses it at any other time. */
  async replaceLines(
    tx: TenantTransaction,
    requisitionId: string,
    values: readonly (typeof lines.$inferInsert)[],
  ): Promise<void> {
    await tx.delete(lines).where(eq(lines.requisitionId, requisitionId));
    await tx.insert(lines).values([...values]);
  }

  /** `undefined`: someone changed the row since `rowVersion` was read. */
  async update(
    tx: TenantTransaction,
    id: string,
    rowVersion: number,
    changes: Partial<typeof requisitions.$inferInsert>,
  ): Promise<RequisitionRow | undefined> {
    const [row] = await tx
      .update(requisitions)
      .set(changes)
      .where(and(eq(requisitions.id, id), eq(requisitions.rowVersion, rowVersion)))
      .returning();
    return row;
  }
}
