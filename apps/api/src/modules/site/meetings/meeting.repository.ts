import { and, getTableColumns, asc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { MeetingPosition } from './meeting-cursor.js';
import {
  agendaItems,
  meetingAgendaDrafts,
  meetingAttendees,
  meetings,
  meetingSeries,
  meetingSeriesInvitees,
  memberships,
  projectMembers,
  projects,
  participants,
  recordPartyGrant,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export type SeriesRow = typeof meetingSeries.$inferSelect;
export type MeetingRow = typeof meetings.$inferSelect & {
  /** Who runs the meeting now: not `ownerOrgId` once its records were handed over. */
  readonly chairOrgId: string;
};

/** The holder of the originator grant; a meeting's maker until the grant is written. */
const meetingColumns = {
  ...getTableColumns(meetings),
  chairOrgId: sql<string>`coalesce((select g.org_id from record_party_grant g
    where g.record_type = 'meeting' and g.record_id = ${meetings.id} and g.grant_role = 'originator'
    limit 1), ${meetings.ownerOrgId})`,
};
export type AgendaDraftRow = typeof meetingAgendaDrafts.$inferSelect;
export type AgendaItemRow = Pick<
  AgendaDraftRow,
  'id' | 'seq' | 'titleEn' | 'titleAr' | 'timeMin' | 'source'
>;
export type AttendeeRow = typeof meetingAttendees.$inferSelect;
export type InviteeRow = typeof meetingSeriesInvitees.$inferSelect;

export interface MeetingFilter {
  readonly seriesId?: string | undefined;
  readonly status?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}

/**
 * Data access for meetings. Every method runs inside a `withScope` transaction, so the record
 * grants of the caller's organisation decide which rows exist for it.
 *
 * A new record is inserted without `RETURNING`: it has no originator grant yet, and the row
 * policy would hide it from the very statement that wrote it.
 */
export class MeetingRepository {
  async insertSeries(tx: TenantTransaction, values: typeof meetingSeries.$inferInsert) {
    await tx.insert(meetingSeries).values(values);
  }

  async insertMeeting(tx: TenantTransaction, values: typeof meetings.$inferInsert) {
    await tx.insert(meetings).values(values);
  }

  async insertAgendaDraft(tx: TenantTransaction, values: typeof meetingAgendaDrafts.$inferInsert) {
    await tx.insert(meetingAgendaDrafts).values(values);
  }

  async insertInvitees(
    tx: TenantTransaction,
    values: (typeof meetingSeriesInvitees.$inferInsert)[],
  ) {
    await tx.insert(meetingSeriesInvitees).values(values);
  }

  async insertAttendees(tx: TenantTransaction, values: (typeof meetingAttendees.$inferInsert)[]) {
    if (values.length > 0) await tx.insert(meetingAttendees).values(values);
  }

  async codeTaken(
    tx: TenantTransaction,
    projectId: string,
    chairOrgId: string,
    code: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ id: meetingSeries.id })
      .from(meetingSeries)
      .where(
        and(
          eq(meetingSeries.projectId, projectId),
          eq(meetingSeries.ownerOrgId, chairOrgId),
          eq(meetingSeries.code, code),
        ),
      );
    return rows.length > 0;
  }

  /** The organisations among `ids` that take part in the project, with how they take part. */
  async participantsOf(
    tx: TenantTransaction,
    projectId: string,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, { readonly hasLogin: boolean }>> {
    const rows = await tx
      .select({ id: participants.organisationId, accessMode: participants.accessMode })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          inArray(participants.organisationId, [...ids]),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      );
    const found = new Map<string, { hasLogin: boolean }>();
    for (const row of rows) {
      const hasLogin = row.accessMode === 'user' || (found.get(row.id)?.hasLogin ?? false);
      found.set(row.id, { hasLogin });
    }
    return found;
  }

  /** The people among `userIds` as `organisation user` pairs they are active members of. */
  async activeMembers(
    tx: TenantTransaction,
    userIds: readonly string[],
  ): Promise<ReadonlySet<string>> {
    if (userIds.length === 0) return new Set();
    const rows = await tx
      .select({ organisationId: memberships.organisationId, userId: memberships.userId })
      .from(memberships)
      .where(
        and(
          inArray(memberships.userId, [...userIds]),
          eq(memberships.status, 'active'),
          isNull(memberships.deletedAt),
        ),
      );
    return new Set(rows.map((row) => `${row.organisationId} ${row.userId}`));
  }

  async series(
    tx: TenantTransaction,
    seriesId: string,
    { lock = false } = {},
  ): Promise<SeriesRow | undefined> {
    const query = tx.select().from(meetingSeries).where(eq(meetingSeries.id, seriesId));
    const [row] = await (lock ? query.for('update') : query);
    return row;
  }

  /** The meetings of the series that have not started, locked until the transaction ends. */
  async notStarted(tx: TenantTransaction, seriesId: string): Promise<readonly MeetingRow[]> {
    return tx
      .select(meetingColumns)
      .from(meetings)
      .where(
        and(
          eq(meetings.seriesId, seriesId),
          inArray(meetings.status, ['scheduled', 'agenda_issued']),
        ),
      )
      .orderBy(asc(meetings.sequenceNo))
      .for('update');
  }

  /** Who runs the series: the holder of its originator grant, its maker before there is one. */
  async chairOfSeries(
    tx: TenantTransaction,
    series: Pick<SeriesRow, 'id' | 'ownerOrgId'>,
  ): Promise<string> {
    const [holder] = await tx
      .select({ orgId: recordPartyGrant.orgId })
      .from(recordPartyGrant)
      .where(
        and(
          eq(recordPartyGrant.recordType, 'meeting_series'),
          eq(recordPartyGrant.recordId, series.id),
          eq(recordPartyGrant.grantRole, 'originator'),
        ),
      )
      .limit(1);
    return holder?.orgId ?? series.ownerOrgId;
  }

  /** Whether the organisation runs the record: its chair, or who it was handed over to. */
  async originates(
    tx: TenantTransaction,
    recordType: 'meeting_series' | 'meeting',
    recordId: string,
    orgId: string,
  ): Promise<boolean> {
    const rows = await tx
      .select({ orgId: recordPartyGrant.orgId })
      .from(recordPartyGrant)
      .where(
        and(
          eq(recordPartyGrant.recordType, recordType),
          eq(recordPartyGrant.recordId, recordId),
          eq(recordPartyGrant.orgId, orgId),
          eq(recordPartyGrant.grantRole, 'originator'),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async endSeries(
    tx: TenantTransaction,
    seriesId: string,
    endReason: string,
    updatedBy: string,
  ): Promise<number> {
    const [row] = await tx
      .update(meetingSeries)
      .set({ status: 'ended', endReason, updatedBy, updatedAt: sql`now()` })
      .where(eq(meetingSeries.id, seriesId))
      .returning({ rowVersion: meetingSeries.rowVersion });
    if (row === undefined) throw new Error('The locked series was not updated.');
    return row.rowVersion;
  }

  async invitees(tx: TenantTransaction, seriesId: string): Promise<readonly InviteeRow[]> {
    return tx
      .select()
      .from(meetingSeriesInvitees)
      .where(eq(meetingSeriesInvitees.recordId, seriesId));
  }

  async meeting(
    tx: TenantTransaction,
    projectId: string,
    meetingId: string,
    { lock = false } = {},
  ): Promise<MeetingRow | undefined> {
    const query = tx
      .select(meetingColumns)
      .from(meetings)
      .where(and(eq(meetings.projectId, projectId), eq(meetings.id, meetingId)));
    const [row] = await (lock ? query.for('update') : query);
    return row;
  }

  async list(
    tx: TenantTransaction,
    projectId: string,
    filter: MeetingFilter,
    { after, limit }: { readonly after: MeetingPosition | undefined; readonly limit: number },
  ): Promise<readonly MeetingRow[]> {
    return tx
      .select(meetingColumns)
      .from(meetings)
      .where(
        and(
          eq(meetings.projectId, projectId),
          filter.seriesId === undefined ? undefined : eq(meetings.seriesId, filter.seriesId),
          filter.status === undefined ? undefined : eq(meetings.status, filter.status),
          filter.from === undefined ? undefined : gte(meetings.occurrenceDate, filter.from),
          filter.to === undefined ? undefined : lte(meetings.occurrenceDate, filter.to),
          after === undefined
            ? undefined
            : sql`(${meetings.scheduledAt}, ${meetings.id}) > (${after.scheduledAt.toISOString()}::timestamptz, ${after.id}::uuid)`,
        ),
      )
      .orderBy(asc(meetings.scheduledAt), asc(meetings.id))
      .limit(limit);
  }

  /** Whether a meeting still to be held stands on or after `date`. */
  async hasUpcoming(tx: TenantTransaction, seriesId: string, date: string): Promise<boolean> {
    const rows = await tx
      .select({ id: meetings.id })
      .from(meetings)
      .where(
        and(
          eq(meetings.seriesId, seriesId),
          inArray(meetings.status, ['scheduled', 'agenda_issued', 'in_progress']),
          gte(meetings.occurrenceDate, date),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /**
   * The latest date the series ever used, cancelled meetings included: the slot of the rule or
   * the date held, whichever is later. A meeting moved earlier still uses up its slot.
   */
  async lastDate(tx: TenantTransaction, seriesId: string): Promise<string | undefined> {
    const [row] = await tx
      .select({
        date: sql<
          string | null
        >`greatest(max(${meetings.slotDate}), max(${meetings.occurrenceDate}))::text`,
      })
      .from(meetings)
      .where(eq(meetings.seriesId, seriesId));
    return row?.date ?? undefined;
  }

  async updateMeeting(
    tx: TenantTransaction,
    meetingId: string,
    values: Partial<typeof meetings.$inferInsert>,
  ): Promise<void> {
    await tx
      .update(meetings)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(meetings.id, meetingId));
  }

  /** The issued agenda, or for the chair before that, its draft. */
  async agenda(tx: TenantTransaction, meetingId: string): Promise<readonly AgendaItemRow[]> {
    const issued = await tx
      .select()
      .from(agendaItems)
      .where(eq(agendaItems.recordId, meetingId))
      .orderBy(asc(agendaItems.seq));
    return issued.length > 0 ? issued : this.draftAgenda(tx, meetingId);
  }

  async draftAgenda(tx: TenantTransaction, meetingId: string): Promise<readonly AgendaDraftRow[]> {
    return tx
      .select()
      .from(meetingAgendaDrafts)
      .where(eq(meetingAgendaDrafts.meetingId, meetingId))
      .orderBy(asc(meetingAgendaDrafts.seq));
  }

  async publishAgenda(tx: TenantTransaction, drafts: readonly AgendaDraftRow[]): Promise<void> {
    await tx
      .insert(agendaItems)
      .values(drafts.map(({ meetingId, ...item }) => ({ ...item, recordId: meetingId })));
  }

  async attendees(tx: TenantTransaction, meetingId: string): Promise<readonly AttendeeRow[]> {
    return tx
      .select()
      .from(meetingAttendees)
      .where(eq(meetingAttendees.recordId, meetingId))
      .orderBy(asc(meetingAttendees.organisationId), asc(meetingAttendees.id));
  }

  /** The people of one organisation with a seat on the project. */
  async seatedUsers(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<readonly string[]> {
    const rows = await tx
      .selectDistinct({ userId: projectMembers.userId })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      .where(
        and(
          eq(projectMembers.projectId, projectId),
          eq(participants.organisationId, organisationId),
          isNull(projectMembers.deletedAt),
          isNull(participants.deletedAt),
        ),
      );
    return rows.map((row) => row.userId);
  }

  /** Which of the companies are recorded on the project without a login, and still take part. */
  async recordOnly(
    tx: TenantTransaction,
    projectId: string,
    organisationIds: readonly string[],
  ): Promise<ReadonlySet<string>> {
    const rows = await tx
      .select({ id: participants.organisationId })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          inArray(participants.organisationId, [...organisationIds]),
          eq(participants.accessMode, 'record_only'),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      );
    return new Set(rows.map((row) => row.id));
  }

  async projectName(tx: TenantTransaction, projectId: string): Promise<string> {
    const [row] = await tx
      .select({ name: projects.name })
      .from(projects)
      .where(eq(projects.id, projectId));
    return row?.name ?? '';
  }

  /** The first meeting of the series still to be held. */
  async nextMeeting(tx: TenantTransaction, seriesId: string): Promise<MeetingRow | undefined> {
    const [row] = await tx
      .select(meetingColumns)
      .from(meetings)
      .where(
        and(
          eq(meetings.seriesId, seriesId),
          inArray(meetings.status, ['scheduled', 'agenda_issued', 'in_progress']),
        ),
      )
      .orderBy(asc(meetings.scheduledAt))
      .limit(1);
    return row;
  }

  /** False when the attendee is not of this meeting. */
  async setAttendance(
    tx: TenantTransaction,
    meetingId: string,
    attendeeId: string,
    attendance: string,
    recordedBy: string,
  ): Promise<boolean> {
    const rows = await tx
      .update(meetingAttendees)
      .set({ attendance, recordedBy, recordedAt: sql`now()` })
      .where(and(eq(meetingAttendees.recordId, meetingId), eq(meetingAttendees.id, attendeeId)))
      .returning({ id: meetingAttendees.id });
    return rows.length > 0;
  }
}
