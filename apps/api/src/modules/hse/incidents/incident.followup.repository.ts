/** The investigation, its causes and the actions. Each call runs inside `withScope`. */
import { and, asc, eq, sql } from 'drizzle-orm';
import {
  incidentActions as actions,
  incidentCauses as causes,
  incidentInvestigations as investigations,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export type InvestigationRow = typeof investigations.$inferSelect;
export type CauseRow = typeof causes.$inferSelect;
export type ActionRow = typeof actions.$inferSelect;

export class IncidentFollowupRepository {
  async investigation(tx: TenantTransaction, incidentId: string): Promise<InvestigationRow | null> {
    const [row] = await tx
      .select()
      .from(investigations)
      .where(eq(investigations.incidentId, incidentId));
    return row ?? null;
  }

  async startInvestigation(
    tx: TenantTransaction,
    row: typeof investigations.$inferInsert,
  ): Promise<void> {
    await tx.insert(investigations).values(row);
  }

  /** One change at the version the caller read. `false`: somebody was first. */
  async changeInvestigation(
    tx: TenantTransaction,
    id: string,
    rowVersion: number,
    values: Partial<typeof investigations.$inferInsert>,
  ): Promise<boolean> {
    const changed = await tx
      .update(investigations)
      .set({ ...values, rowVersion: sql`${investigations.rowVersion} + 1` })
      .where(and(eq(investigations.id, id), eq(investigations.rowVersion, rowVersion)))
      .returning({ id: investigations.id });
    return changed.length > 0;
  }

  async causes(tx: TenantTransaction, investigationId: string): Promise<CauseRow[]> {
    return tx
      .select()
      .from(causes)
      .where(eq(causes.investigationId, investigationId))
      .orderBy(asc(causes.position));
  }

  async replaceCauses(
    tx: TenantTransaction,
    investigationId: string,
    rows: (typeof causes.$inferInsert)[],
  ): Promise<void> {
    await tx.delete(causes).where(eq(causes.investigationId, investigationId));
    if (rows.length > 0) await tx.insert(causes).values(rows);
  }

  async actions(tx: TenantTransaction, incidentId: string): Promise<ActionRow[]> {
    return tx
      .select()
      .from(actions)
      .where(eq(actions.incidentId, incidentId))
      .orderBy(asc(actions.seq));
  }

  async action(tx: TenantTransaction, incidentId: string, id: string): Promise<ActionRow | null> {
    const [row] = await tx
      .select()
      .from(actions)
      .where(and(eq(actions.incidentId, incidentId), eq(actions.id, id)));
    return row ?? null;
  }

  async addAction(tx: TenantTransaction, row: typeof actions.$inferInsert): Promise<void> {
    await tx.insert(actions).values(row);
  }

  async changeAction(
    tx: TenantTransaction,
    id: string,
    rowVersion: number,
    values: Partial<typeof actions.$inferInsert>,
  ): Promise<boolean> {
    const changed = await tx
      .update(actions)
      .set({ ...values, rowVersion: sql`${actions.rowVersion} + 1` })
      .where(and(eq(actions.id, id), eq(actions.rowVersion, rowVersion)))
      .returning({ id: actions.id });
    return changed.length > 0;
  }
}
