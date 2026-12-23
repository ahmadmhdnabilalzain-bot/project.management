import type { MinuteItemInput } from '@pm/contracts';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  meetingActions,
  meetingMinuteAttendees,
  meetingMinuteDrafts,
  meetingMinuteItems,
  meetingMinutes,
  organisations,
  participants,
  projectMemberRoles,
  projectMembers,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export type DraftRow = Omit<typeof meetingMinuteDrafts.$inferSelect, 'items'> & {
  readonly items: MinuteItemInput[];
};
export type MinutesRow = typeof meetingMinutes.$inferSelect;
export type MinuteItemRow = typeof meetingMinuteItems.$inferSelect;
export type ActionRow = typeof meetingActions.$inferSelect;
export type MinuteAttendeeRow = typeof meetingMinuteAttendees.$inferSelect;

export type CompanyNames = ReadonlyMap<
  string,
  { readonly nameEn: string; readonly nameAr: string | null }
>;

export interface ProjectCompany {
  readonly organisationId: string;
  readonly partyType: string;
  readonly active: boolean;
  readonly hasLogin: boolean;
}

/** Runs inside a `withScope` transaction: what the company was not given does not exist here. */
export class MinutesRepository {
  async draft(
    tx: TenantTransaction,
    meetingId: string,
    { lock = false } = {},
  ): Promise<DraftRow | undefined> {
    const query = tx
      .select()
      .from(meetingMinuteDrafts)
      .where(eq(meetingMinuteDrafts.meetingId, meetingId));
    const [row] = await (lock ? query.for('update') : query);
    // Written only through the request schema, so what is read back has its shape.
    return row as DraftRow | undefined;
  }

  /** False when another request started it first. */
  async insertDraft(
    tx: TenantTransaction,
    values: typeof meetingMinuteDrafts.$inferInsert,
  ): Promise<boolean> {
    const result = await tx.insert(meetingMinuteDrafts).values(values).onConflictDoNothing();
    return result.rowCount === 1;
  }

  async saveDraft(
    tx: TenantTransaction,
    id: string,
    items: MinuteItemInput[],
    updatedBy: string,
  ): Promise<void> {
    await tx
      .update(meetingMinuteDrafts)
      .set({ items, updatedBy, updatedAt: sql`now()` })
      .where(eq(meetingMinuteDrafts.id, id));
  }

  /** The latest version of a meeting's minutes, or the one version asked for by its own id. */
  async issued(
    tx: TenantTransaction,
    projectId: string,
    which: { readonly meetingId: string } | { readonly minutesId: string },
  ): Promise<MinutesRow | undefined> {
    const [row] = await tx
      .select()
      .from(meetingMinutes)
      .where(
        and(
          eq(meetingMinutes.projectId, projectId),
          'meetingId' in which
            ? eq(meetingMinutes.meetingId, which.meetingId)
            : eq(meetingMinutes.id, which.minutesId),
        ),
      )
      .orderBy(desc(meetingMinutes.versionNo))
      .limit(1);
    return row;
  }

  async items(tx: TenantTransaction, minutesId: string): Promise<readonly MinuteItemRow[]> {
    return tx
      .select()
      .from(meetingMinuteItems)
      .where(eq(meetingMinuteItems.minutesId, minutesId))
      .orderBy(asc(meetingMinuteItems.seq));
  }

  async attendees(tx: TenantTransaction, minutesId: string): Promise<readonly MinuteAttendeeRow[]> {
    return tx
      .select()
      .from(meetingMinuteAttendees)
      .where(eq(meetingMinuteAttendees.minutesId, minutesId))
      .orderBy(asc(meetingMinuteAttendees.organisationId), asc(meetingMinuteAttendees.id));
  }

  async actions(tx: TenantTransaction, ids: readonly string[]): Promise<readonly ActionRow[]> {
    if (ids.length === 0) return [];
    return tx
      .select()
      .from(meetingActions)
      .where(inArray(meetingActions.id, [...ids]));
  }

  async companies(tx: TenantTransaction, projectId: string): Promise<readonly ProjectCompany[]> {
    const rows = await tx
      .select({
        organisationId: participants.organisationId,
        partyType: participants.partyType,
        status: participants.status,
        accessMode: participants.accessMode,
      })
      .from(participants)
      .where(and(eq(participants.projectId, projectId), isNull(participants.deletedAt)));
    return rows.map(({ status, accessMode, ...row }) => ({
      ...row,
      active: status === 'active',
      hasLogin: accessMode === 'user',
    }));
  }

  /** Companies of the project with a seat in one of the roles. */
  async companiesWithRole(
    tx: TenantTransaction,
    projectId: string,
    roleKeys: readonly string[],
  ): Promise<ReadonlySet<string>> {
    const rows = await tx
      .selectDistinct({ id: participants.organisationId })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      .innerJoin(projectMemberRoles, eq(projectMemberRoles.projectMemberId, projectMembers.id))
      .where(
        and(
          eq(projectMembers.projectId, projectId),
          inArray(projectMemberRoles.roleKey, [...roleKeys]),
          isNull(projectMembers.deletedAt),
          isNull(participants.deletedAt),
        ),
      );
    return new Set(rows.map((row) => row.id));
  }

  async personNames(
    tx: TenantTransaction,
    userIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    if (userIds.length === 0) return new Map();
    const rows = await tx
      .select({ id: users.id, name: users.displayName })
      .from(users)
      .where(inArray(users.id, [...new Set(userIds)]));
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  async companyNames(tx: TenantTransaction, ids: readonly string[]): Promise<CompanyNames> {
    if (ids.length === 0) return new Map();
    const rows = await tx
      .select({
        id: organisations.id,
        nameEn: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
      })
      .from(organisations)
      .where(inArray(organisations.id, [...new Set(ids)]));
    return new Map(rows.map(({ id, ...name }) => [id, name]));
  }

  async insertMinutes(tx: TenantTransaction, values: typeof meetingMinutes.$inferInsert) {
    await tx.insert(meetingMinutes).values(values);
  }

  async insertAttendees(
    tx: TenantTransaction,
    values: (typeof meetingMinuteAttendees.$inferInsert)[],
  ) {
    if (values.length > 0) await tx.insert(meetingMinuteAttendees).values(values);
  }

  async insertItem(tx: TenantTransaction, values: typeof meetingMinuteItems.$inferInsert) {
    await tx.insert(meetingMinuteItems).values(values);
  }

  async insertAction(tx: TenantTransaction, values: typeof meetingActions.$inferInsert) {
    await tx.insert(meetingActions).values(values);
  }
}
