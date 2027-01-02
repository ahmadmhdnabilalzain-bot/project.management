import { and, asc, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import { lookAheadItem, wbsNodes } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export type NewLookAheadItem = typeof lookAheadItem.$inferInsert;
type Changeable = 'plannedStart' | 'plannedFinish' | 'status' | 'constraints';
export type LookAheadChange = { [Key in Changeable]?: NewLookAheadItem[Key] | undefined };

/** Planned items that touch the days from `from` to `to`, both included. */
export interface Window {
  readonly from: string;
  readonly to: string;
}

const COLUMNS = {
  id: lookAheadItem.id,
  activityId: lookAheadItem.wbsNodeId,
  activityCode: wbsNodes.code,
  activityNameEn: wbsNodes.nameEn,
  activityNameAr: wbsNodes.nameAr,
  plannedStart: lookAheadItem.plannedStart,
  plannedFinish: lookAheadItem.plannedFinish,
  status: lookAheadItem.status,
  constraints: lookAheadItem.constraints,
  rowVersion: lookAheadItem.rowVersion,
};

/** All SQL of the look-ahead list. Every method runs inside the caller's project scope. */
export class LookAheadRepository {
  list(tx: TenantTransaction, projectId: string, window: Window | null, limit: number) {
    const touching: (SQL | undefined)[] =
      window === null
        ? []
        : [
            eq(lookAheadItem.status, 'planned'),
            lte(lookAheadItem.plannedStart, window.to),
            gte(lookAheadItem.plannedFinish, window.from),
          ];
    return this.select(tx)
      .where(and(eq(lookAheadItem.projectId, projectId), ...touching))
      .orderBy(asc(lookAheadItem.plannedStart), asc(wbsNodes.code), asc(lookAheadItem.id))
      .limit(limit);
  }

  /** The item, locked until the transaction ends. */
  async forUpdate(tx: TenantTransaction, projectId: string, id: string) {
    const [row] = await this.select(tx)
      .where(and(eq(lookAheadItem.projectId, projectId), eq(lookAheadItem.id, id)))
      .for('update', { of: lookAheadItem });
    return row ?? null;
  }

  async count(tx: TenantTransaction, projectId: string): Promise<number> {
    return tx.$count(lookAheadItem, eq(lookAheadItem.projectId, projectId));
  }

  async insert(tx: TenantTransaction, values: NewLookAheadItem): Promise<string> {
    const [row] = await tx.insert(lookAheadItem).values(values).returning({ id: lookAheadItem.id });
    if (row === undefined) throw new Error('An inserted look-ahead item returns its row.');
    return row.id;
  }

  async update(tx: TenantTransaction, id: string, change: LookAheadChange): Promise<void> {
    await tx
      .update(lookAheadItem)
      .set({ ...change, rowVersion: sql`${lookAheadItem.rowVersion} + 1`, updatedAt: sql`now()` })
      .where(eq(lookAheadItem.id, id));
  }

  private select(tx: TenantTransaction) {
    return tx
      .select(COLUMNS)
      .from(lookAheadItem)
      .innerJoin(wbsNodes, eq(wbsNodes.id, lookAheadItem.wbsNodeId))
      .$dynamic();
  }
}
