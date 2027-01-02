import { and, asc, desc, eq, getTableColumns, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import {
  meetingActionEvents,
  meetingActions,
  meetings,
  participants,
  projectMemberRoles,
  projectMembers,
  recordPartyGrant,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ActionRow } from '../minutes/minutes.repository.js';

export type ActionEventRow = typeof meetingActionEvents.$inferSelect;

export interface ActionPage {
  readonly seriesId?: string | undefined;
  readonly open?: boolean | undefined;
  readonly after?: { readonly dueOn: string; readonly id: string } | undefined;
  readonly limit: number;
}

/**
 * The join that makes a list start from the company's own grants, so that neither its rows nor
 * its time tells of actions the company was not given (RULINGS §30).
 */
const grantedTo = (orgId: string) =>
  and(
    eq(recordPartyGrant.tenantId, meetingActions.tenantId),
    eq(recordPartyGrant.recordType, 'meeting_action'),
    eq(recordPartyGrant.recordId, meetingActions.id),
    eq(recordPartyGrant.orgId, orgId),
  );

/** Runs inside a `withScope` transaction. */
export class ActionsRepository {
  async find(
    tx: TenantTransaction,
    projectId: string,
    actionId: string,
    { lock = false } = {},
  ): Promise<ActionRow | undefined> {
    const query = tx
      .select()
      .from(meetingActions)
      .where(and(eq(meetingActions.projectId, projectId), eq(meetingActions.id, actionId)));
    const [row] = await (lock ? query.for('update') : query);
    return row;
  }

  async list(
    tx: TenantTransaction,
    projectId: string,
    orgId: string,
    { seriesId, open, after, limit }: ActionPage,
  ): Promise<readonly ActionRow[]> {
    return tx
      .select(getTableColumns(meetingActions))
      .from(recordPartyGrant)
      .innerJoin(meetingActions, grantedTo(orgId))
      .where(
        and(
          eq(meetingActions.projectId, projectId),
          seriesId === undefined ? undefined : eq(meetingActions.seriesId, seriesId),
          open === true ? ne(meetingActions.status, 'accepted') : undefined,
          after === undefined
            ? undefined
            : sql`(${meetingActions.dueOn}, ${meetingActions.id}) > (${after.dueOn}::date, ${after.id}::uuid)`,
        ),
      )
      .orderBy(asc(meetingActions.dueOn), asc(meetingActions.id))
      .limit(limit);
  }

  /** Open actions of the meetings of a series held before this one. */
  async carried(
    tx: TenantTransaction,
    orgId: string,
    meeting: { readonly seriesId: string; readonly scheduledAt: Date },
  ): Promise<readonly ActionRow[]> {
    return tx
      .select(getTableColumns(meetingActions))
      .from(recordPartyGrant)
      .innerJoin(meetingActions, grantedTo(orgId))
      .innerJoin(meetings, eq(meetings.id, meetingActions.meetingId))
      .where(
        and(
          eq(meetingActions.seriesId, meeting.seriesId),
          ne(meetingActions.status, 'accepted'),
          lt(meetings.scheduledAt, meeting.scheduledAt),
        ),
      )
      .orderBy(asc(meetingActions.dueOn), asc(meetingActions.ref));
  }

  async events(tx: TenantTransaction, actionId: string): Promise<readonly ActionEventRow[]> {
    return tx
      .select()
      .from(meetingActionEvents)
      .where(eq(meetingActionEvents.actionId, actionId))
      .orderBy(asc(meetingActionEvents.at), asc(meetingActionEvents.id));
  }

  async update(
    tx: TenantTransaction,
    actionId: string,
    values: { readonly status?: string; readonly flaggedAt?: Date | null },
  ): Promise<void> {
    await tx
      .update(meetingActions)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(meetingActions.id, actionId));
  }

  /** Who said it was done, while it waits for the check. */
  async reporter(tx: TenantTransaction, actionId: string): Promise<string | undefined> {
    const [row] = await tx
      .select({ userId: meetingActionEvents.byUserId })
      .from(meetingActionEvents)
      .where(
        and(
          eq(meetingActionEvents.actionId, actionId),
          eq(meetingActionEvents.kind, 'reported_done'),
        ),
      )
      .orderBy(desc(meetingActionEvents.at), desc(meetingActionEvents.id))
      .limit(1);
    return row?.userId;
  }

  /** Whether the company has somebody else, seated on the project, in one of these roles. */
  async hasOtherSeated(
    tx: TenantTransaction,
    projectId: string,
    { orgId, userId, roles }: { orgId: string; userId: string; roles: readonly string[] },
  ): Promise<boolean> {
    const found = await tx
      .select({ userId: projectMembers.userId })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      .innerJoin(projectMemberRoles, eq(projectMemberRoles.projectMemberId, projectMembers.id))
      .where(
        and(
          eq(projectMembers.projectId, projectId),
          eq(participants.organisationId, orgId),
          ne(projectMembers.userId, userId),
          inArray(projectMemberRoles.roleKey, [...roles]),
          isNull(projectMembers.deletedAt),
          isNull(participants.deletedAt),
        ),
      )
      .limit(1);
    return found.length > 0;
  }

  async addEvent(tx: TenantTransaction, values: typeof meetingActionEvents.$inferInsert) {
    await tx.insert(meetingActionEvents).values(values);
  }
}
