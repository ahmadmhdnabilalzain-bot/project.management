/** Storage of penalties, their amounts and the parties of the project. */
import { authorityInspections } from '../inspections/inspections.schema.js';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { attachments, participants } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ProjectParty } from '../domain/penalty-parties.js';
import { authorityPenalties, authorityPenaltyAmounts } from './penalties.schema.js';

export type PenaltyRow = typeof authorityPenalties.$inferSelect;
export type NewPenalty = typeof authorityPenalties.$inferInsert;
export type AmountRow = typeof authorityPenaltyAmounts.$inferSelect;
export type NewAmount = typeof authorityPenaltyAmounts.$inferInsert;

export const PENALTY_NOTICE_RECORD_TYPE = 'authority_penalty_notice';

export interface RecordedAmount {
  readonly penaltyId: string;
  readonly hostOrgId: string;
  readonly issuedToOrgId: string;
}
export class AuthorityPenaltyRepository {
  async insert(tx: TenantTransaction, row: NewPenalty): Promise<void> {
    await tx.insert(authorityPenalties).values(row);
  }

  async find(tx: TenantTransaction, projectId: string, id: string): Promise<PenaltyRow | null> {
    const t = authorityPenalties;
    const [row] = await tx
      .select()
      .from(t)
      .where(and(eq(t.projectId, projectId), eq(t.id, id)));
    return row ?? null;
  }

  /** Locks the penalty, so that two people typing its amount write one row after the other. */
  async lock(tx: TenantTransaction, projectId: string, id: string): Promise<PenaltyRow | null> {
    const t = authorityPenalties;
    const [row] = await tx
      .select()
      .from(t)
      .where(and(eq(t.projectId, projectId), eq(t.id, id)))
      .for('update');
    return row ?? null;
  }

  ofVisit(tx: TenantTransaction, projectId: string, inspectionId: string): Promise<PenaltyRow[]> {
    const t = authorityPenalties;
    return tx
      .select()
      .from(t)
      .where(and(eq(t.projectId, projectId), eq(t.inspectionId, inspectionId)))
      .orderBy(asc(t.seq));
  }

  citing(tx: TenantTransaction, projectId: string, attachmentId: string): Promise<PenaltyRow[]> {
    const t = authorityPenalties;
    return tx
      .select()
      .from(t)
      .where(and(eq(t.projectId, projectId), eq(t.noticeAttachmentId, attachmentId)));
  }

  async update(
    tx: TenantTransaction,
    row: PenaltyRow,
    change: Partial<Pick<PenaltyRow, 'status' | 'statusReason' | 'amountRecorded'>>,
    userId: string,
  ): Promise<void> {
    const t = authorityPenalties;
    await tx
      .update(t)
      .set({ ...change, updatedBy: userId, updatedAt: new Date() })
      .where(and(eq(t.projectId, row.projectId), eq(t.id, row.id)));
  }

  /** The database shows the row only to a company that holds a grant on it. */
  async amountOf(
    tx: TenantTransaction,
    projectId: string,
    penaltyId: string,
  ): Promise<AmountRow | null> {
    const t = authorityPenaltyAmounts;
    const [row] = await tx
      .select()
      .from(t)
      .where(and(eq(t.projectId, projectId), eq(t.penaltyId, penaltyId)));
    return row ?? null;
  }

  /** The project's host, who receives the records a company leaves behind. */
  async projectHost(tx: TenantTransaction, projectId: string): Promise<string | null> {
    const t = participants;
    const [row] = await tx
      .select({ organisationId: t.organisationId })
      .from(t)
      .where(and(eq(t.projectId, projectId), eq(t.isHost, true), isNull(t.deletedAt)))
      .limit(1);
    return row?.organisationId ?? null;
  }

  /** Which of these penalties have an amount the caller's company is shown. */
  async amountsSeen(
    tx: TenantTransaction,
    projectId: string,
    penaltyIds: readonly string[],
  ): Promise<ReadonlySet<string>> {
    if (penaltyIds.length === 0) return new Set();
    const t = authorityPenaltyAmounts;
    const rows = await tx
      .select({ penaltyId: t.penaltyId })
      .from(t)
      .where(and(eq(t.projectId, projectId), inArray(t.penaltyId, [...penaltyIds])));
    return new Set(rows.map((row) => row.penaltyId));
  }

  /** No `RETURNING`: the row is hidden from its own writer until the grant exists. */
  async insertAmount(tx: TenantTransaction, row: NewAmount): Promise<void> {
    await tx.insert(authorityPenaltyAmounts).values(row);
  }

  async updateAmount(
    tx: TenantTransaction,
    row: AmountRow,
    change: Pick<NewAmount, 'amountMinor' | 'currency' | 'receiptNo' | 'paidOn' | 'updatedBy'>,
  ): Promise<void> {
    const t = authorityPenaltyAmounts;
    await tx
      .update(t)
      .set({ ...change, updatedAt: new Date() })
      .where(and(eq(t.projectId, row.projectId), eq(t.id, row.id)));
  }

  /** Every penalty of the project that has an amount on record, and who it concerns. No amount. */
  async recordedAmounts(tx: TenantTransaction, projectId: string): Promise<RecordedAmount[]> {
    const t = authorityPenalties;
    const visits = authorityInspections;
    return tx
      .select({
        penaltyId: t.id,
        hostOrgId: visits.hostOrgId,
        issuedToOrgId: t.issuedToOrgId,
      })
      .from(t)
      .innerJoin(visits, eq(visits.id, t.inspectionId))
      .where(and(eq(t.projectId, projectId), eq(t.amountRecorded, true)))
      .orderBy(asc(t.id));
  }

  /** The companies taking part in the project now. */
  async parties(tx: TenantTransaction, projectId: string): Promise<ProjectParty[]> {
    const t = participants;
    const rows = await tx
      .select({
        organisationId: t.organisationId,
        partyType: t.partyType,
        accessMode: t.accessMode,
      })
      .from(t)
      .where(and(eq(t.projectId, projectId), eq(t.status, 'active'), isNull(t.deletedAt)))
      .orderBy(asc(t.organisationId));
    return rows.map((row) => ({
      organisationId: row.organisationId,
      partyType: row.partyType as ProjectParty['partyType'],
      hasLogin: row.accessMode === 'user',
    }));
  }

  /** The scan state and visit of a file put forward as a penalty's notice. */
  async noticeFile(
    tx: TenantTransaction,
    projectId: string,
    attachmentId: string,
  ): Promise<{ status: string; inspectionId: string } | null> {
    const t = attachments;
    const [row] = await tx
      .select({ status: t.status, inspectionId: t.recordId })
      .from(t)
      .where(
        and(
          eq(t.projectId, projectId),
          eq(t.id, attachmentId),
          eq(t.recordType, PENALTY_NOTICE_RECORD_TYPE),
        ),
      );
    return row ?? null;
  }
}
