/** The authority notices and the class history. Each call runs inside `withScope`. */
import { and, asc, eq, sql } from 'drizzle-orm';
import {
  incidentAuthorityNotices as notices,
  incidentCases,
  incidentClassHistory,
  incidents,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export type NoticeRow = typeof notices.$inferSelect;

export class IncidentNoticeRepository {
  async list(tx: TenantTransaction, incidentId: string): Promise<NoticeRow[]> {
    return tx
      .select()
      .from(notices)
      .where(eq(notices.incidentId, incidentId))
      .orderBy(asc(notices.dueAt), asc(notices.ruleKey), asc(notices.step));
  }

  async insert(tx: TenantTransaction, rows: (typeof notices.$inferInsert)[]): Promise<void> {
    if (rows.length > 0) await tx.insert(notices).values(rows);
  }

  /** One change of one notice at the version the caller read. `false`: somebody was first. */
  async change(
    tx: TenantTransaction,
    id: string,
    rowVersion: number,
    values: Partial<typeof notices.$inferInsert>,
  ): Promise<boolean> {
    const changed = await tx
      .update(notices)
      .set({ ...values, rowVersion: sql`${notices.rowVersion} + 1` })
      .where(and(eq(notices.id, id), eq(notices.rowVersion, rowVersion)))
      .returning({ id: notices.id });
    return changed.length > 0;
  }

  async classify(
    tx: TenantTransaction,
    id: string,
    rowVersion: number,
    values: Partial<typeof incidents.$inferInsert>,
  ): Promise<boolean> {
    const changed = await tx
      .update(incidents)
      .set({ ...values, rowVersion: sql`${incidents.rowVersion} + 1` })
      .where(and(eq(incidents.id, id), eq(incidents.rowVersion, rowVersion)))
      .returning({ id: incidents.id });
    return changed.length > 0;
  }

  async classifyCase(
    tx: TenantTransaction,
    caseId: string,
    injuryClass: string,
    lostDays: number,
  ): Promise<void> {
    await tx
      .update(incidentCases)
      .set({ injuryClass, lostDays, rowVersion: sql`${incidentCases.rowVersion} + 1` })
      .where(eq(incidentCases.id, caseId));
  }

  async history(
    tx: TenantTransaction,
    rows: (typeof incidentClassHistory.$inferInsert)[],
  ): Promise<void> {
    if (rows.length > 0) await tx.insert(incidentClassHistory).values(rows);
  }
}
