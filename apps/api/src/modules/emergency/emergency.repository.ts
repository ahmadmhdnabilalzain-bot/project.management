import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { organisations } from '../../platform/database/schema/organisations.js';
import { participants } from '../../platform/database/schema/participants.js';
import { emergencyEntries, emergencyExternalContacts, emergencyPlans } from './emergency.schema.js';

export type PlanRow = typeof emergencyPlans.$inferSelect;
export type EntryRow = typeof emergencyEntries.$inferSelect;
export type ExternalRow = typeof emergencyExternalContacts.$inferSelect;
export type NewEntry = typeof emergencyEntries.$inferInsert;
export type NewExternal = typeof emergencyExternalContacts.$inferInsert;

/** Out of the way of the order index while a list is renumbered. */
const ORDER_PARKING = 10_000;

export interface EmergencyCompany {
  readonly participantId: string;
  readonly organisationId: string;
  readonly nameEn: string;
  readonly nameAr: string | null;
  readonly partyType: string;
  readonly status: string;
  readonly accessMode: string;
}

/** The queries of the tree. Each write bumps the row version. */
export class EmergencyRepository {
  companies(tx: TenantTransaction, projectId: string): Promise<EmergencyCompany[]> {
    return tx
      .select({
        participantId: participants.id,
        organisationId: participants.organisationId,
        nameEn: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
        partyType: participants.partyType,
        status: participants.status,
        accessMode: participants.accessMode,
      })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        and(
          eq(participants.projectId, projectId),
          inArray(participants.status, ['active', 'suspended']),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(asc(participants.createdAt), asc(participants.id));
  }

  /** `lock`: writes of one plan take turns, so two lines never get the same place. */
  async plan(tx: TenantTransaction, projectId: string, lock = false): Promise<PlanRow | undefined> {
    const query = tx.select().from(emergencyPlans).where(eq(emergencyPlans.projectId, projectId));
    const [row] = await (lock ? query.for('update') : query);
    return row;
  }

  async insertPlan(tx: TenantTransaction, plan: typeof emergencyPlans.$inferInsert) {
    const rows = await tx.insert(emergencyPlans).values(plan).onConflictDoNothing().returning();
    return rows[0];
  }

  async changePlan(
    tx: TenantTransaction,
    plan: PlanRow,
    change: Partial<typeof emergencyPlans.$inferInsert>,
  ): Promise<void> {
    await tx
      .update(emergencyPlans)
      .set({ ...change, rowVersion: plan.rowVersion + 1 })
      .where(eq(emergencyPlans.id, plan.id));
  }

  /** The lines that are on a list, each list in call order. */
  entries(tx: TenantTransaction, projectId: string): Promise<EntryRow[]> {
    return tx
      .select()
      .from(emergencyEntries)
      .where(and(eq(emergencyEntries.projectId, projectId), ne(emergencyEntries.status, 'retired')))
      .orderBy(asc(emergencyEntries.emergencyKind), asc(emergencyEntries.callOrder));
  }

  async lastOrder(tx: TenantTransaction, projectId: string, kind: string): Promise<number> {
    const [row] = await tx
      .select({ last: sql<number>`coalesce(max(${emergencyEntries.callOrder}), 0)::int` })
      .from(emergencyEntries)
      .where(
        and(
          eq(emergencyEntries.projectId, projectId),
          eq(emergencyEntries.emergencyKind, kind),
          ne(emergencyEntries.status, 'retired'),
        ),
      );
    return row?.last ?? 0;
  }

  async insertEntries(tx: TenantTransaction, entries: readonly NewEntry[]): Promise<EntryRow[]> {
    return tx
      .insert(emergencyEntries)
      .values([...entries])
      .returning();
  }

  async changeEntry(
    tx: TenantTransaction,
    entry: EntryRow,
    change: Partial<NewEntry>,
  ): Promise<void> {
    await tx
      .update(emergencyEntries)
      .set({ ...change, rowVersion: entry.rowVersion + 1 })
      .where(eq(emergencyEntries.id, entry.id));
  }

  /** Writes the new places of one list; `ids` names every line of it, in order. */
  async reorder(
    tx: TenantTransaction,
    ids: readonly string[],
    stamp: { readonly updatedBy: string; readonly updatedAt: Date },
  ): Promise<void> {
    await tx
      .update(emergencyEntries)
      .set({ callOrder: sql`${emergencyEntries.callOrder} + ${ORDER_PARKING}` })
      .where(inArray(emergencyEntries.id, [...ids]));
    for (const [index, id] of ids.entries()) {
      await tx
        .update(emergencyEntries)
        .set({
          ...stamp,
          callOrder: index + 1,
          rowVersion: sql`${emergencyEntries.rowVersion} + 1`,
        })
        .where(eq(emergencyEntries.id, id));
    }
  }

  /** Every outside service that is still in use. */
  externals(tx: TenantTransaction, projectId: string): Promise<ExternalRow[]> {
    return tx
      .select()
      .from(emergencyExternalContacts)
      .where(
        and(
          eq(emergencyExternalContacts.projectId, projectId),
          eq(emergencyExternalContacts.status, 'active'),
        ),
      )
      .orderBy(asc(emergencyExternalContacts.createdAt), asc(emergencyExternalContacts.id));
  }

  insertExternals(tx: TenantTransaction, rows: readonly NewExternal[]): Promise<ExternalRow[]> {
    return tx
      .insert(emergencyExternalContacts)
      .values([...rows])
      .returning();
  }

  async changeExternal(
    tx: TenantTransaction,
    row: ExternalRow,
    change: Partial<NewExternal>,
  ): Promise<void> {
    await tx
      .update(emergencyExternalContacts)
      .set({ ...change, rowVersion: row.rowVersion + 1 })
      .where(eq(emergencyExternalContacts.id, row.id));
  }
}
