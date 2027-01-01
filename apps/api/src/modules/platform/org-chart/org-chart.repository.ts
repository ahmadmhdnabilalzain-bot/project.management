import { and, asc, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import { StaleVersionError } from '../../../platform/concurrency/index.js';
import {
  organisations,
  participants,
  positionHolder,
  positionRequirement,
  projectMembers,
  projectPosition,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { staffRoles } from '../../staff-documents/staff-documents.schema.js';

/** The tiers a seat may have. The database refuses the others (worker trades and labour). */
export const SEAT_TIERS = ['management', 'engineer', 'supervisor'] as const;

export interface ChartCompany {
  readonly participantId: string;
  readonly organisationId: string;
  readonly nameEn: string;
  readonly nameAr: string | null;
  readonly partyType: string;
  readonly status: string;
  readonly accessMode: string;
  readonly isHost: boolean;
}

export type SeatRow = typeof projectPosition.$inferSelect;
export type HolderRow = typeof positionHolder.$inferSelect;
export type RoleRow = Pick<
  typeof staffRoles.$inferSelect,
  'id' | 'code' | 'nameEn' | 'nameAr' | 'sortOrder' | 'tier' | 'partyTypes'
>;

/** The only reads and writes of the chart's tables. Nothing here joins a worker or a document. */
export class OrgChartRepository {
  companies(tx: TenantTransaction, projectId: string): Promise<ChartCompany[]> {
    return tx
      .select({
        participantId: participants.id,
        organisationId: participants.organisationId,
        nameEn: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
        partyType: participants.partyType,
        status: participants.status,
        accessMode: participants.accessMode,
        isHost: participants.isHost,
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

  roles(tx: TenantTransaction): Promise<RoleRow[]> {
    return tx
      .select({
        id: staffRoles.id,
        code: staffRoles.code,
        nameEn: staffRoles.nameEn,
        nameAr: staffRoles.nameAr,
        sortOrder: staffRoles.sortOrder,
        tier: staffRoles.tier,
        partyTypes: staffRoles.partyTypes,
      })
      .from(staffRoles)
      .orderBy(asc(staffRoles.sortOrder), asc(staffRoles.code));
  }

  requirements(tx: TenantTransaction) {
    return tx.select().from(positionRequirement);
  }

  seats(tx: TenantTransaction, projectId: string): Promise<SeatRow[]> {
    return tx
      .select()
      .from(projectPosition)
      .where(and(eq(projectPosition.projectId, projectId), isNull(projectPosition.deletedAt)))
      .orderBy(asc(projectPosition.createdAt), asc(projectPosition.id));
  }

  async seat(tx: TenantTransaction, projectId: string, id: string): Promise<SeatRow | undefined> {
    const [row] = await tx
      .select()
      .from(projectPosition)
      .where(
        and(
          eq(projectPosition.projectId, projectId),
          eq(projectPosition.id, id),
          isNull(projectPosition.deletedAt),
        ),
      )
      // A holding added and the seat removed at the same moment take turns.
      .for('update');
    return row;
  }

  /** Those who hold a seat now: not ended and not removed. */
  currentHolders(tx: TenantTransaction, projectId: string, positionId?: string) {
    const only: SQL | undefined =
      positionId === undefined ? undefined : eq(positionHolder.positionId, positionId);
    return tx
      .select({ holder: positionHolder, userName: users.displayName })
      .from(positionHolder)
      .leftJoin(users, eq(users.id, positionHolder.userId))
      .where(
        and(
          eq(positionHolder.projectId, projectId),
          isNull(positionHolder.deletedAt),
          isNull(positionHolder.validTo),
          only,
        ),
      )
      .orderBy(asc(positionHolder.createdAt), asc(positionHolder.id));
  }

  async holder(
    tx: TenantTransaction,
    projectId: string,
    positionId: string,
    id: string,
  ): Promise<HolderRow | undefined> {
    const [row] = await tx
      .select()
      .from(positionHolder)
      .where(
        and(
          eq(positionHolder.projectId, projectId),
          eq(positionHolder.positionId, positionId),
          eq(positionHolder.id, id),
          isNull(positionHolder.deletedAt),
        ),
      );
    return row;
  }

  members(tx: TenantTransaction, projectId: string, participantIds: readonly string[]) {
    if (participantIds.length === 0) return Promise.resolve([]);
    return tx
      .select({
        participantId: projectMembers.participantId,
        userId: projectMembers.userId,
        name: users.displayName,
      })
      .from(projectMembers)
      .innerJoin(users, eq(users.id, projectMembers.userId))
      .where(
        and(
          eq(projectMembers.projectId, projectId),
          inArray(projectMembers.participantId, [...participantIds]),
          isNull(projectMembers.deletedAt),
        ),
      )
      .orderBy(asc(users.displayName), asc(projectMembers.userId));
  }

  async insertSeat(tx: TenantTransaction, seat: typeof projectPosition.$inferInsert) {
    const [row] = await tx.insert(projectPosition).values(seat).returning();
    if (row === undefined) throw new Error('A seat was not stored.');
    return row;
  }

  async insertHolder(tx: TenantTransaction, holder: typeof positionHolder.$inferInsert) {
    const [row] = await tx.insert(positionHolder).values(holder).returning();
    if (row === undefined) throw new Error('A holder was not stored.');
    return row;
  }

  async updateSeat(
    tx: TenantTransaction,
    id: string,
    expected: number,
    change: Partial<typeof projectPosition.$inferInsert>,
  ): Promise<number> {
    const [row] = await tx
      .update(projectPosition)
      .set(change)
      .where(and(eq(projectPosition.id, id), eq(projectPosition.rowVersion, expected)))
      .returning({ rowVersion: projectPosition.rowVersion });
    if (row !== undefined) return row.rowVersion;
    const [now] = await tx
      .select({ rowVersion: projectPosition.rowVersion })
      .from(projectPosition)
      .where(eq(projectPosition.id, id));
    throw new StaleVersionError(expected, now?.rowVersion ?? expected);
  }

  async updateHolder(
    tx: TenantTransaction,
    id: string,
    expected: number,
    change: Partial<typeof positionHolder.$inferInsert>,
  ): Promise<number> {
    const [row] = await tx
      .update(positionHolder)
      .set(change)
      .where(and(eq(positionHolder.id, id), eq(positionHolder.rowVersion, expected)))
      .returning({ rowVersion: positionHolder.rowVersion });
    if (row !== undefined) return row.rowVersion;
    const [now] = await tx
      .select({ rowVersion: positionHolder.rowVersion })
      .from(positionHolder)
      .where(eq(positionHolder.id, id));
    throw new StaleVersionError(expected, now?.rowVersion ?? expected);
  }
}
