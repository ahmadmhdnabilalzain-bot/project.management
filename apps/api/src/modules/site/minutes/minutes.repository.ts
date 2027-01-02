import type { MinuteItemInput } from '@pm/contracts';
import { and, asc, desc, eq, exists, inArray, isNull, sql } from 'drizzle-orm';
import {
  meetingActions,
  meetingMinuteAttendees,
  meetingMinuteDrafts,
  meetingMinuteItems,
  meetingMinuteNoCopies,
  meetingMinutes,
  organisations,
  participants,
  projectMemberRoles,
  projectMembers,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Place } from './domain/standing.js';

export type DraftRow = Omit<typeof meetingMinuteDrafts.$inferSelect, 'items'> & {
  readonly items: MinuteItemInput[];
};
export type MinutesRow = typeof meetingMinutes.$inferSelect;
export type MinuteItemRow = typeof meetingMinuteItems.$inferSelect;
export type ActionRow = typeof meetingActions.$inferSelect;
export type NoCopyRow = typeof meetingMinuteNoCopies.$inferSelect;
export type MinuteAttendeeRow = typeof meetingMinuteAttendees.$inferSelect;

export type CompanyNames = ReadonlyMap<
  string,
  { readonly nameEn: string; readonly nameAr: string | null }
>;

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

  /**
   * The minutes of the latest held meeting the company was given an item of. Row security decides
   * both: a header without a readable item is not an answer.
   */
  async latest(tx: TenantTransaction, projectId: string): Promise<MinutesRow | undefined> {
    const readableItem = tx
      .select({ one: sql`1` })
      .from(meetingMinuteItems)
      .where(eq(meetingMinuteItems.minutesId, meetingMinutes.id));
    const [row] = await tx
      .select()
      .from(meetingMinutes)
      .where(and(eq(meetingMinutes.projectId, projectId), exists(readableItem)))
      .orderBy(desc(meetingMinutes.heldOn), desc(meetingMinutes.issuedAt), desc(meetingMinutes.id))
      .limit(1);
    return row;
  }

  /** One issued version by id; `lock` holds it until the transaction ends. */
  async find(
    tx: TenantTransaction,
    id: string,
    { lock = false }: { readonly lock?: boolean } = {},
  ): Promise<MinutesRow | undefined> {
    const query = tx.select().from(meetingMinutes).where(eq(meetingMinutes.id, id));
    const [row] = await (lock ? query.for('update') : query);
    return row;
  }

  async attachApproval(tx: TenantTransaction, id: string, instanceId: string): Promise<void> {
    await tx
      .update(meetingMinutes)
      .set({ workflowInstanceId: instanceId })
      .where(eq(meetingMinutes.id, id));
  }

  /** False when the version is approved already. */
  async approve(
    tx: TenantTransaction,
    id: string,
    approval: {
      readonly approvedAt: Date;
      readonly approvedBy: string;
      readonly approvedByName: string;
    },
  ): Promise<boolean> {
    const rows = await tx
      .update(meetingMinutes)
      .set({ ...approval, status: 'approved' })
      .where(and(eq(meetingMinutes.id, id), eq(meetingMinutes.status, 'issued_for_comment')))
      .returning({ id: meetingMinutes.id });
    return rows.length > 0;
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

  /** Every place every company has or had on the project. */
  async places(tx: TenantTransaction, projectId: string): Promise<readonly Place[]> {
    const rows = await tx
      .select({
        organisationId: participants.organisationId,
        partyType: participants.partyType,
        status: participants.status,
        accessMode: participants.accessMode,
        deletedAt: participants.deletedAt,
      })
      .from(participants)
      .where(eq(participants.projectId, projectId));
    return rows.map(({ deletedAt, ...row }) => ({ ...row, deleted: deletedAt !== null }));
  }

  async noCopies(tx: TenantTransaction, minutesId: string): Promise<readonly NoCopyRow[]> {
    return tx
      .select()
      .from(meetingMinuteNoCopies)
      .where(
        and(eq(meetingMinuteNoCopies.minutesId, minutesId), isNull(meetingMinuteNoCopies.givenAt)),
      )
      .orderBy(asc(meetingMinuteNoCopies.organisationId));
  }

  async insertNoCopies(
    tx: TenantTransaction,
    values: (typeof meetingMinuteNoCopies.$inferInsert)[],
  ) {
    if (values.length > 0) await tx.insert(meetingMinuteNoCopies).values(values);
  }

  /** False when another request gave it first. */
  async markGiven(tx: TenantTransaction, id: string, givenBy: string): Promise<boolean> {
    const result = await tx
      .update(meetingMinuteNoCopies)
      .set({ givenAt: sql`now()`, givenBy })
      .where(and(eq(meetingMinuteNoCopies.id, id), isNull(meetingMinuteNoCopies.givenAt)));
    return result.rowCount === 1;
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
