import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import {
  meetingSeries,
  memberships,
  organisations,
  participants,
  projectMembers,
  recordPartyGrant,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export interface CompanyName {
  readonly nameEn: string;
  readonly nameAr: string | null;
}

export interface ProjectCompany extends CompanyName {
  readonly organisationId: string;
}

export interface Colleague {
  readonly userId: string;
  readonly name: string;
}

export interface SeriesTitle {
  readonly id: string;
  readonly titleEn: string | null;
  readonly titleAr: string | null;
}

/**
 * The names the meeting screens show. Every method runs inside a `withScope` transaction: a
 * series the company holds no grant on does not exist here.
 */
export class MeetingScreenRepository {
  async companyNames(
    tx: TenantTransaction,
    organisationIds: readonly string[],
  ): Promise<ReadonlyMap<string, CompanyName>> {
    const rows = await tx
      .select({
        id: organisations.id,
        nameEn: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
      })
      .from(organisations)
      .where(inArray(organisations.id, [...new Set(organisationIds)]));
    return new Map(rows.map(({ id, ...name }) => [id, name]));
  }

  /**
   * The company that runs each series: the holder of the originator grant, which after a
   * hand-over is not the company that made it (RULINGS section 21).
   */
  async runners(
    tx: TenantTransaction,
    seriesIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    const rows = await tx
      .select({ seriesId: recordPartyGrant.recordId, orgId: recordPartyGrant.orgId })
      .from(recordPartyGrant)
      .where(
        and(
          eq(recordPartyGrant.recordType, 'meeting_series'),
          eq(recordPartyGrant.grantRole, 'originator'),
          inArray(recordPartyGrant.recordId, [...new Set(seriesIds)]),
        ),
      );
    return new Map(rows.map((row) => [row.seriesId, row.orgId]));
  }

  async seriesTitles(
    tx: TenantTransaction,
    seriesIds: readonly string[],
  ): Promise<ReadonlyMap<string, SeriesTitle>> {
    const rows = await tx
      .select({
        id: meetingSeries.id,
        titleEn: meetingSeries.titleEn,
        titleAr: meetingSeries.titleAr,
      })
      .from(meetingSeries)
      .where(inArray(meetingSeries.id, [...new Set(seriesIds)]));
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** The people of `organisationId` among `userIds`, with their names. */
  async names(
    tx: TenantTransaction,
    organisationId: string,
    userIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    if (userIds.length === 0) return new Map();
    const rows = await tx
      .select({ userId: users.id, name: users.displayName })
      .from(users)
      .innerJoin(memberships, eq(memberships.userId, users.id))
      .where(and(eq(memberships.organisationId, organisationId), inArray(users.id, [...userIds])));
    return new Map(rows.map((row) => [row.userId, row.name]));
  }

  /** The companies that take part now, which are the ones a new series may invite. */
  async companies(tx: TenantTransaction, projectId: string): Promise<readonly ProjectCompany[]> {
    return tx
      .selectDistinct({
        organisationId: organisations.id,
        nameEn: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
      })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(asc(organisations.legalNameEn), asc(organisations.id));
  }

  /** The people of one company with a seat on the project. */
  async colleagues(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<readonly Colleague[]> {
    return tx
      .selectDistinct({ userId: users.id, name: users.displayName })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      .innerJoin(users, eq(users.id, projectMembers.userId))
      .innerJoin(
        memberships,
        and(
          eq(memberships.userId, users.id),
          eq(memberships.organisationId, participants.organisationId),
        ),
      )
      .where(
        and(
          eq(projectMembers.projectId, projectId),
          eq(participants.organisationId, organisationId),
          eq(memberships.status, 'active'),
          isNull(memberships.deletedAt),
          isNull(projectMembers.deletedAt),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(asc(users.displayName), asc(users.id));
  }
}
