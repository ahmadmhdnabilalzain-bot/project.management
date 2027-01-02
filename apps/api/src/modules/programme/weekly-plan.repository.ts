/** All SQL of the weekly plan. Every method runs inside the caller's project-scoped transaction. */
import type { Commitment } from '@pm/contracts';
import { and, asc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import {
  organisations,
  participants,
  programme,
  programmeActivity,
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
  'isDone' | 'reason' | 'markedBy' | 'markedAt' | 'createdAt' | 'earlierAnswers'
>;

/** A commitment as stored: what the caller may do with it is the service's to say. */
export type StoredCommitment = Omit<Commitment, 'isRemovable'> & {
  readonly recordedByOrgId: string;
};

const company = {
  orgId: organisations.id,
  nameEn: organisations.legalNameEn,
  nameAr: organisations.legalNameAr,
};

export class WeeklyPlanRepository {
  /** The commitments that match, by activity code and company. */
  private async read(tx: TenantTransaction, where: SQL | undefined): Promise<StoredCommitment[]> {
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
        recordedByOrgId: programmeCommitment.recordedByOrgId,
      })
      .from(programmeCommitment)
      .innerJoin(organisations, eq(organisations.id, programmeCommitment.companyOrgId))
      .where(where)
      .orderBy(asc(programmeCommitment.code), asc(organisations.legalNameEn));
    return rows;
  }

  ofWeek(tx: TenantTransaction, projectId: string, weekStart: string): Promise<StoredCommitment[]> {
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
  ): Promise<(StoredCommitment & { readonly weekStart: string }) | null> {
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
      .set({
        ...answer,
        markedAt: sql`now()`,
        // The right-hand side reads the row as it was: a changed answer keeps the one before.
        earlierAnswers: sql`case when ${programmeCommitment.isDone} is null then ${programmeCommitment.earlierAnswers}
          else ${programmeCommitment.earlierAnswers} || jsonb_build_object(
            'isDone', ${programmeCommitment.isDone}, 'reason', ${programmeCommitment.reason},
            'markedBy', ${programmeCommitment.markedBy}, 'markedAt', ${programmeCommitment.markedAt}) end`,
      })
      .where(and(eq(programmeCommitment.projectId, projectId), eq(programmeCommitment.id, id)));
  }

  async remove(tx: TenantTransaction, projectId: string, id: string): Promise<void> {
    await tx
      .delete(programmeCommitment)
      .where(and(eq(programmeCommitment.projectId, projectId), eq(programmeCommitment.id, id)));
  }

  /** One activity as a commitment names it, without reading the rest of the programme. */
  async activity(tx: TenantTransaction, projectId: string, id: string) {
    const [row] = await tx
      .select({
        id: programmeActivity.id,
        code: programmeActivity.code,
        nameEn: programmeActivity.nameEn,
        nameAr: programmeActivity.nameAr,
        status: programmeActivity.status,
      })
      .from(programmeActivity)
      .where(and(eq(programmeActivity.projectId, projectId), eq(programmeActivity.id, id)));
    return row;
  }

  /** The company that keeps the programme. */
  async keeper(tx: TenantTransaction, projectId: string): Promise<Company | undefined> {
    const [row] = await tx
      .select(company)
      .from(programme)
      .innerJoin(organisations, eq(organisations.id, programme.ownerOrgId))
      .where(eq(programme.projectId, projectId));
    return row;
  }

  /** Every company that only ever took part as a domestic subcontractor, gone ones too. */
  async domesticSubcontractors(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<ReadonlySet<string>> {
    const rows = await tx
      .select({ orgId: participants.organisationId })
      .from(participants)
      .where(eq(participants.projectId, projectId))
      .groupBy(participants.organisationId)
      .having(sql`bool_and(${participants.partyType} = 'domestic_subcontractor')`);
    return new Set(rows.map(({ orgId }) => orgId));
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
