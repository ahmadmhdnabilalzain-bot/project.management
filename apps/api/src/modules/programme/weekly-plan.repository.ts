/** All SQL of the weekly plan. Every method runs inside the caller's project-scoped transaction. */
import type { Commitment } from '@pm/contracts';
import { and, asc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import {
  organisations,
  participants,
  programmeCommitment,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/** The parties that do site work, and so can commit to it. */
const DOING_PARTIES = [
  'main_contractor',
  'enabling_contractor',
  'nominated_subcontractor',
  'domestic_subcontractor',
] as const;

export interface Company {
  readonly orgId: string;
  readonly nameEn: string;
  readonly nameAr: string | null;
}

export type NewCommitment = Omit<
  typeof programmeCommitment.$inferInsert,
  'isDone' | 'reason' | 'markedBy' | 'markedAt' | 'createdAt'
>;

const company = {
  orgId: organisations.id,
  nameEn: organisations.legalNameEn,
  nameAr: organisations.legalNameAr,
};

export class WeeklyPlanRepository {
  /** The commitments that match, by activity code and company. */
  private async read(tx: TenantTransaction, where: SQL | undefined): Promise<Commitment[]> {
    const rows = await tx
      .select({
        id: programmeCommitment.id,
        activityId: programmeCommitment.activityId,
        code: programmeCommitment.code,
        nameEn: programmeCommitment.nameEn,
        nameAr: programmeCommitment.nameAr,
        company,
        note: programmeCommitment.note,
        isDone: programmeCommitment.isDone,
        reason: programmeCommitment.reason,
      })
      .from(programmeCommitment)
      .innerJoin(organisations, eq(organisations.id, programmeCommitment.companyOrgId))
      .where(where)
      .orderBy(asc(programmeCommitment.code), asc(organisations.legalNameEn));
    return rows;
  }

  ofWeek(tx: TenantTransaction, projectId: string, weekStart: string): Promise<Commitment[]> {
    return this.read(
      tx,
      and(
        eq(programmeCommitment.projectId, projectId),
        eq(programmeCommitment.weekStart, weekStart),
      ),
    );
  }

  async find(
    tx: TenantTransaction,
    projectId: string,
    id: string,
  ): Promise<(Commitment & { readonly weekStart: string }) | null> {
    const [row] = await tx
      .select({ weekStart: programmeCommitment.weekStart })
      .from(programmeCommitment)
      .where(and(eq(programmeCommitment.projectId, projectId), eq(programmeCommitment.id, id)));
    const [commitment] = await this.read(
      tx,
      and(eq(programmeCommitment.projectId, projectId), eq(programmeCommitment.id, id)),
    );
    return row === undefined || commitment === undefined
      ? null
      : { ...commitment, weekStart: row.weekStart };
  }

  async insert(tx: TenantTransaction, commitment: NewCommitment): Promise<void> {
    await tx.insert(programmeCommitment).values(commitment);
  }

  async answer(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    answer: { readonly isDone: boolean; readonly reason: string | null; readonly markedBy: string },
  ): Promise<void> {
    await tx
      .update(programmeCommitment)
      .set({ ...answer, markedAt: sql`now()` })
      .where(and(eq(programmeCommitment.projectId, projectId), eq(programmeCommitment.id, id)));
  }

  async remove(tx: TenantTransaction, projectId: string, id: string): Promise<void> {
    await tx
      .delete(programmeCommitment)
      .where(and(eq(programmeCommitment.projectId, projectId), eq(programmeCommitment.id, id)));
  }

  /** The companies on the project that do site work, by name. */
  async contractors(tx: TenantTransaction, projectId: string): Promise<Company[]> {
    return tx
      .selectDistinct(company)
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        and(
          eq(participants.projectId, projectId),
          inArray(participants.partyType, [...DOING_PARTIES]),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(asc(organisations.legalNameEn));
  }
}
