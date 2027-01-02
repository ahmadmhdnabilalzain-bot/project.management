/**
 * Storage of visits, attendees and actions. Every method takes the caller's scoped transaction, so
 * the WSH policies keep each statement inside the tenant and the project.
 */
import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNull,
  lt,
  ne,
  notExists,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { ChainSituation } from '../domain/inspection.js';
import {
  attachments,
  authorityInspectionActions,
  authorityInspectionAttendees,
  authorityInspections,
  authorityRequirements,
  locationNodes,
  participants,
  projectMembers,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export type VisitRow = typeof authorityInspections.$inferSelect;
export type ActionRow = typeof authorityInspectionActions.$inferSelect;
export type AttendeeRow = typeof authorityInspectionAttendees.$inferSelect;
export type NewVisit = typeof authorityInspections.$inferInsert;
export type NewAction = typeof authorityInspectionActions.$inferInsert;
export type NewAttendee = typeof authorityInspectionAttendees.$inferInsert;
export type VisitChanges = Partial<Omit<VisitRow, 'id' | 'tenantId' | 'projectId' | 'rowVersion'>>;
export type ActionChanges = Partial<
  Pick<
    ActionRow,
    | 'status'
    | 'assignedOrgId'
    | 'assignedUserId'
    | 'doneAt'
    | 'doneBy'
    | 'doneUserIds'
    | 'closedAt'
    | 'closedBy'
    | 'workflowInstanceId'
  >
>;

export const VISIT_RECORD_TYPE = 'authority_inspection';

export interface VisitFilter {
  readonly status?: string | undefined;
  readonly authorityKey?: string | undefined;
  readonly inspectionType?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly locationNodeId?: string | undefined;
  readonly requirementId?: string | undefined;
  readonly reportOverdue?: boolean | undefined;
  readonly hasOpenActions?: boolean | undefined;
  readonly limit: number;
}

/** The day a visit is booked for, as the calendar of the UAE reads it. */
const bookedDay = sql`(${authorityInspections.scheduledStart} at time zone 'Asia/Dubai')::date`;

/** Whether a visit of the outer query has, or has not, an action that is not closed. */
function openActions(tx: TenantTransaction, wanted: boolean): SQL {
  const a = authorityInspectionActions;
  const open = tx
    .select({ one: sql`1` })
    .from(a)
    .where(and(eq(a.inspectionId, authorityInspections.id), ne(a.status, 'closed')));
  return wanted ? exists(open) : notExists(open);
}

export class AuthorityVisitRepository {
  async insert(tx: TenantTransaction, visit: NewVisit): Promise<void> {
    await tx.insert(authorityInspections).values(visit);
  }

  async find(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<VisitRow | null> {
    const t = authorityInspections;
    const query = tx
      .select()
      .from(t)
      .where(and(eq(t.projectId, projectId), eq(t.id, id)));
    const [row] = await (options.lock === true ? query.for('update') : query);
    return row ?? null;
  }

  /**
   * One lock for a whole chain, on its first visit, for a change to all of them: two such changes
   * that started from different visits would otherwise wait for each other. `no key update`, so
   * that a next attempt, whose foreign key reads the first, is not held up.
   */
  async lockChain(tx: TenantTransaction, projectId: string, rootId: string): Promise<void> {
    const t = authorityInspections;
    await tx
      .select({ id: t.id })
      .from(t)
      .where(and(eq(t.projectId, projectId), eq(t.id, rootId)))
      .for('no key update');
  }

  /** One row more than the page holds, so that the reader knows whether there is another. */
  list(
    tx: TenantTransaction,
    projectId: string,
    filter: VisitFilter,
    after?: number,
  ): Promise<VisitRow[]> {
    const t = authorityInspections;
    const where: (SQL | undefined)[] = [
      eq(t.projectId, projectId),
      after === undefined ? undefined : lt(t.seq, after),
      filter.status === undefined ? undefined : eq(t.status, filter.status),
      filter.authorityKey === undefined ? undefined : eq(t.authorityKey, filter.authorityKey),
      filter.inspectionType === undefined ? undefined : eq(t.inspectionType, filter.inspectionType),
      // A visit booked for a period matches when the period touches the asked days.
      filter.from === undefined
        ? undefined
        : sql`coalesce(${bookedDay}, ${t.windowEnd}) >= ${filter.from}`,
      filter.to === undefined
        ? undefined
        : sql`coalesce(${bookedDay}, ${t.windowStart}) <= ${filter.to}`,
      filter.reportOverdue === undefined
        ? undefined
        : filter.reportOverdue
          ? eq(t.status, 'held')
          : ne(t.status, 'held'),
      filter.locationNodeId === undefined ? undefined : eq(t.locationNodeId, filter.locationNodeId),
      filter.requirementId === undefined ? undefined : eq(t.requirementId, filter.requirementId),
      filter.hasOpenActions === undefined ? undefined : openActions(tx, filter.hasOpenActions),
    ];
    return tx
      .select()
      .from(t)
      .where(and(...where))
      .orderBy(desc(t.seq))
      .limit(filter.limit + 1);
  }

  /** Every attempt of these chains. */
  chains(
    tx: TenantTransaction,
    projectId: string,
    rootIds: readonly string[],
  ): Promise<VisitRow[]> {
    const t = authorityInspections;
    if (rootIds.length === 0) return Promise.resolve([]);
    return tx
      .select()
      .from(t)
      .where(and(eq(t.projectId, projectId), inArray(t.chainRootId, [...rootIds])))
      .orderBy(asc(t.attemptNo));
  }

  async update(
    tx: TenantTransaction,
    id: string,
    changes: VisitChanges,
    userId: string,
  ): Promise<void> {
    await tx
      .update(authorityInspections)
      .set({ ...changes, updatedBy: userId, updatedAt: sql`now()` })
      .where(eq(authorityInspections.id, id));
  }

  /** Every attempt of one chain of visits, first to last. */
  chain(tx: TenantTransaction, projectId: string, rootId: string): Promise<VisitRow[]> {
    const t = authorityInspections;
    return tx
      .select()
      .from(t)
      .where(and(eq(t.projectId, projectId), eq(t.chainRootId, rootId)))
      .orderBy(asc(t.attemptNo));
  }

  /** The chains of one kind of visit at one place that still have an action to close. */
  async openChainsAt(
    tx: TenantTransaction,
    projectId: string,
    inspectionType: string,
    locationNodeId: string,
  ): Promise<{ chainRootId: string; openCount: number }[]> {
    const v = authorityInspections;
    const a = authorityInspectionActions;
    return tx
      .select({ chainRootId: v.chainRootId, openCount: sql<number>`count(*)::int` })
      .from(a)
      .innerJoin(v, eq(v.id, a.inspectionId))
      .where(
        and(
          eq(v.projectId, projectId),
          eq(v.inspectionType, inspectionType),
          eq(v.locationNodeId, locationNodeId),
          sql`${a.status} <> 'closed'`,
        ),
      )
      .groupBy(v.chainRootId);
  }

  /** For the engine's hooks, which know the record and the project of their transaction. */
  async findActionInScope(
    tx: TenantTransaction,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<ActionRow | null> {
    const t = authorityInspectionActions;
    const query = tx.select().from(t).where(eq(t.id, id));
    const [row] = await (options.lock === true ? query.for('update') : query);
    return row ?? null;
  }

  async insertAction(tx: TenantTransaction, action: NewAction): Promise<void> {
    await tx.insert(authorityInspectionActions).values(action);
  }

  async findAction(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<ActionRow | null> {
    const t = authorityInspectionActions;
    const query = tx
      .select()
      .from(t)
      .where(and(eq(t.projectId, projectId), eq(t.id, id)));
    const [row] = await (options.lock === true ? query.for('update') : query);
    return row ?? null;
  }

  actionsOf(
    tx: TenantTransaction,
    projectId: string,
    visitIds: readonly string[],
  ): Promise<ActionRow[]> {
    const t = authorityInspectionActions;
    if (visitIds.length === 0) return Promise.resolve([]);
    return tx
      .select()
      .from(t)
      .where(and(eq(t.projectId, projectId), inArray(t.inspectionId, [...visitIds])))
      .orderBy(asc(t.dueOn), asc(t.createdAt), asc(t.id));
  }

  async updateAction(
    tx: TenantTransaction,
    id: string,
    changes: ActionChanges,
    userId: string,
  ): Promise<void> {
    await tx
      .update(authorityInspectionActions)
      .set({ ...changes, updatedBy: userId, updatedAt: sql`now()` })
      .where(eq(authorityInspectionActions.id, id));
  }

  attendeesOf(tx: TenantTransaction, projectId: string, visitId: string): Promise<AttendeeRow[]> {
    const t = authorityInspectionAttendees;
    return tx
      .select()
      .from(t)
      .where(and(eq(t.projectId, projectId), eq(t.inspectionId, visitId)))
      .orderBy(asc(t.createdAt), asc(t.id));
  }

  async insertAttendee(tx: TenantTransaction, attendee: NewAttendee): Promise<void> {
    await tx.insert(authorityInspectionAttendees).values(attendee);
  }

  /** The scan state of a file filed on this visit, or `null` when there is none such. */
  async fileOf(
    tx: TenantTransaction,
    projectId: string,
    visitId: string,
    attachmentId: string,
  ): Promise<string | null> {
    const [row] = await tx
      .select({ status: attachments.status })
      .from(attachments)
      .where(
        and(
          eq(attachments.id, attachmentId),
          eq(attachments.projectId, projectId),
          eq(attachments.recordType, VISIT_RECORD_TYPE),
          eq(attachments.recordId, visitId),
        ),
      );
    return row?.status ?? null;
  }

  async placeExists(tx: TenantTransaction, projectId: string, id: string): Promise<boolean> {
    const rows = await tx
      .select({ id: locationNodes.id })
      .from(locationNodes)
      .where(
        and(
          eq(locationNodes.projectId, projectId),
          eq(locationNodes.id, id),
          isNull(locationNodes.deletedAt),
        ),
      );
    return rows.length > 0;
  }

  /** Only an item that a visit answers can take one. */
  async isInspectionItem(tx: TenantTransaction, projectId: string, id: string): Promise<boolean> {
    const t = authorityRequirements;
    const rows = await tx
      .select({ id: t.id })
      .from(t)
      .where(and(eq(t.projectId, projectId), eq(t.id, id), eq(t.evidenceKind, 'inspection')));
    return rows.length > 0;
  }

  /** Whether a company still has a seat on the project, suspended or not. */
  private async takesPart(
    tx: TenantTransaction,
    projectId: string,
    orgId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, orgId),
          ne(participants.status, 'removed'),
          isNull(participants.deletedAt),
        ),
      );
    return rows.length > 0;
  }

  /** Each of them signs in: `participants_access_mode_by_type` allows no record-only one. */
  private async mainContractors(tx: TenantTransaction, projectId: string): Promise<string[]> {
    const rows = await tx
      .selectDistinct({ orgId: participants.organisationId })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.partyType, 'main_contractor'),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      );
    return rows.map((row) => row.orgId);
  }

  /** Who takes part in a chain of visits today: its host, and who could stand in. */
  async situationOf(
    tx: TenantTransaction,
    projectId: string,
    hostOrgId: string,
  ): Promise<ChainSituation> {
    return {
      hostTakesPart: await this.takesPart(tx, projectId, hostOrgId),
      mainContractors: await this.mainContractors(tx, projectId),
    };
  }

  async isOnProject(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
    userId: string | undefined,
  ): Promise<boolean> {
    const of = and(
      eq(participants.projectId, projectId),
      eq(participants.organisationId, organisationId),
      eq(participants.status, 'active'),
      isNull(participants.deletedAt),
    );
    const rows =
      userId === undefined
        ? await tx.select({ id: participants.id }).from(participants).where(of)
        : await tx
            .select({ id: participants.id })
            .from(participants)
            .innerJoin(projectMembers, eq(projectMembers.participantId, participants.id))
            .where(and(of, eq(projectMembers.userId, userId), isNull(projectMembers.deletedAt)));
    return rows.length > 0;
  }
}
