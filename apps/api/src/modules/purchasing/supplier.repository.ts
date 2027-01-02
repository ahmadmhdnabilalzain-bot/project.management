import { and, eq, getTableColumns } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { exactInstant, type InstantPosition } from '../../platform/http/cursor/instant-position.js';
import { newestFirst, olderThan } from './purchasing.paging.js';
import { purchaseSuppliers as suppliers } from './purchasing.schema.js';

export type SupplierRow = typeof suppliers.$inferSelect;

export class SupplierRepository {
  list(tx: TenantTransaction, limit: number, after: InstantPosition | undefined) {
    return tx
      .select({ ...getTableColumns(suppliers), at: exactInstant(suppliers.createdAt) })
      .from(suppliers)
      .where(olderThan(suppliers.createdAt, suppliers.id, after))
      .orderBy(...newestFirst(suppliers.createdAt, suppliers.id))
      .limit(limit);
  }

  async find(tx: TenantTransaction, id: string): Promise<SupplierRow | undefined> {
    const [row] = await tx.select().from(suppliers).where(eq(suppliers.id, id));
    return row;
  }

  /**
   * The row as it stands once no other transaction is changing it, held so until this one ends:
   * a suspension or a new licence date cannot slip between the judgement and the issue.
   */
  async hold(tx: TenantTransaction, id: string): Promise<SupplierRow | undefined> {
    const [row] = await tx.select().from(suppliers).where(eq(suppliers.id, id)).for('share');
    return row;
  }

  async insert(tx: TenantTransaction, values: typeof suppliers.$inferInsert): Promise<SupplierRow> {
    const [row] = await tx.insert(suppliers).values(values).returning();
    if (row === undefined) throw new Error('A supplier insert returned no row.');
    return row;
  }

  /** `undefined`: someone changed the row since `rowVersion` was read. */
  async update(
    tx: TenantTransaction,
    id: string,
    rowVersion: number,
    changes: Partial<typeof suppliers.$inferInsert>,
  ): Promise<SupplierRow | undefined> {
    const [row] = await tx
      .update(suppliers)
      .set(changes)
      .where(and(eq(suppliers.id, id), eq(suppliers.rowVersion, rowVersion)))
      .returning();
    return row;
  }
}
