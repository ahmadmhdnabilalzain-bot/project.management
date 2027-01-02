import { randomUUID } from 'node:crypto';
import { meetingChangedV1, type MEETING_CHANGES } from '@pm/contracts';
import type {
  AddAgendaItemRequest,
  CancelMeetingRequest,
  ListMeetingsQuery,
  MeetingStatus,
  RecordAttendanceRequest,
  RescheduleMeetingRequest,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { type CalendarService, civilDate } from '../../../platform/calendar/index.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { Outbox } from '../../../platform/events/outbox.js';
import { assertMayWrite, assertTakesPart } from '../site-access.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import type { SiteCaller } from '../site-settings.service.js';
import {
  AttendanceIncompleteError,
  MeetingStateError,
  NotChairError,
  ProjectNotFoundError,
} from '../site.errors.js';
import { siteDate } from '../weather/weather-days.js';
import { grantedInvitees, type MeetingGenerator, siteInstant } from './meeting-generator.js';
import { decodeMeetingCursor, pageOf } from './meeting-cursor.js';
import type { MeetingRepository, MeetingRow } from './meeting.repository.js';
import { assertProject, invalid, type MeetingDetail, meetingDetail } from './meeting-reader.js';
import type { MeetingSeriesService } from './meeting-series.service.js';

interface Command {
  readonly principal: Principal;
  readonly projectId: string;
  readonly meetingId: string;
  readonly expectedVersion: number;
  readonly from: readonly MeetingStatus[];
}

interface Outcome {
  readonly action: string;
  readonly values?: Partial<MeetingRow>;
  /** What changed beside the meeting row, for the audit trail. */
  readonly audit?: { readonly before?: object; readonly after: object };
  /** Set when the invited people are told. */
  readonly notice?: (typeof MEETING_CHANGES)[number];
}

/** One meeting: reading it and moving it through its states (design 03 sections 2.6 and 3.3). */
export class MeetingService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly meetings: MeetingRepository,
    private readonly generator: MeetingGenerator,
    private readonly series: Pick<MeetingSeriesService, 'generateNext' | 'inviteesOf'>,
    private readonly settings: Pick<SiteSettingsRepository, 'find' | 'projectExists'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly calendar: Pick<CalendarService, 'forTenant'>,
    private readonly now: () => Date = () => new Date(),
    private readonly outbox: Pick<Outbox, 'emit'> = new Outbox(),
  ) {}

  async get(caller: SiteCaller, projectId: string, meetingId: string): Promise<MeetingDetail> {
    return this.read(caller, projectId, (tx) =>
      meetingDetail(this.meetings, tx, projectId, meetingId),
    );
  }

  async list(
    caller: SiteCaller,
    projectId: string,
    { limit, cursor, ...filter }: ListMeetingsQuery,
  ): Promise<{ readonly items: readonly MeetingRow[]; readonly nextCursor: string | null }> {
    const page = { after: decodeMeetingCursor(cursor), limit: limit + 1 };
    return this.read(caller, projectId, async (tx) => {
      const rows = await this.meetings.list(tx, projectId, filter, page);
      return pageOf(rows, limit, ({ scheduledAt, id }) => ({ scheduledAt, id }));
    });
  }

  async addAgendaItem(
    tx: TenantTransaction,
    command: Omit<Command, 'from'>,
    item: AddAgendaItemRequest,
  ): Promise<MeetingDetail> {
    return this.command(tx, { ...command, from: ['scheduled'] }, async (tx, meeting) => {
      const { userId } = command.principal;
      const agenda = await this.meetings.draftAgenda(tx, meeting.id);
      const id = randomUUID();
      const { tenantId, projectId, ownerOrgId } = meeting;
      await this.meetings.insertAgendaDraft(tx, {
        ...item,
        id,
        tenantId,
        projectId,
        ownerOrgId,
        meetingId: meeting.id,
        seq: (agenda.at(-1)?.seq ?? 0) + 1,
        createdBy: userId,
      });
      return { action: 'meeting.agenda_item_added' };
    });
  }

  /**
   * From here on whoever holds the meeting reads its agenda, a company suspended since included
   * (RULINGS section 15: suspended reads). Companies invited now are addressed again, so one that
   * has had its login since the meeting was generated holds it too.
   */
  async issueAgenda(tx: TenantTransaction, command: Omit<Command, 'from'>): Promise<MeetingDetail> {
    return this.command(tx, { ...command, from: ['scheduled'] }, async (tx, meeting) => {
      const agenda = await this.meetings.draftAgenda(tx, meeting.id);
      if (agenda.length === 0) throw new MeetingStateError('The agenda has no item yet.');
      const { invitees, participants } = await this.series.inviteesOf(tx, meeting);
      await this.generator.address(
        tx,
        command.principal.userId,
        meeting,
        grantedInvitees(invitees, participants, meeting.chairOrgId),
      );
      await this.meetings.publishAgenda(tx, agenda);
      return {
        action: 'meeting.agenda_issued',
        values: { status: 'agenda_issued' },
        notice: 'agenda_issued',
      };
    });
  }

  async open(tx: TenantTransaction, command: Omit<Command, 'from'>): Promise<MeetingDetail> {
    return this.command(tx, { ...command, from: ['agenda_issued'] }, () =>
      Promise.resolve({
        action: 'meeting.opened',
        values: { status: 'in_progress' },
      }),
    );
  }

  async recordAttendance(
    tx: TenantTransaction,
    command: Omit<Command, 'from'>,
    { entries }: RecordAttendanceRequest,
  ): Promise<MeetingDetail> {
    const from = ['in_progress', 'held'] as const;
    return this.command(tx, { ...command, from }, async (tx, meeting) => {
      const before = await this.meetings.attendees(tx, meeting.id);
      for (const [index, entry] of entries.entries()) {
        const found = await this.meetings.setAttendance(
          tx,
          meeting.id,
          entry.attendeeId,
          entry.attendance,
          command.principal.userId,
        );
        if (!found) throw invalid(`body.entries.${index}.attendeeId`, 'is not of this meeting');
      }
      const was = before.map(({ id, attendance }) => ({ attendeeId: id, attendance }));
      return {
        action: 'attendance.recorded',
        audit: { before: { attendance: was }, after: { entries } },
      };
    });
  }

  async close(tx: TenantTransaction, command: Omit<Command, 'from'>): Promise<MeetingDetail> {
    return this.command(tx, { ...command, from: ['in_progress'] }, async (tx, meeting) => {
      const attendees = await this.meetings.attendees(tx, meeting.id);
      if (attendees.some((attendee) => attendee.attendance === null)) {
        throw new AttendanceIncompleteError();
      }
      return { action: 'meeting.held', values: { status: 'held', heldAt: this.now() } };
    });
  }

  async cancel(
    tx: TenantTransaction,
    command: Omit<Command, 'from'>,
    { reason }: CancelMeetingRequest,
  ): Promise<MeetingDetail> {
    const from = ['scheduled', 'agenda_issued'] as const;
    return this.command(tx, { ...command, from }, () =>
      Promise.resolve({
        action: 'meeting.cancelled',
        values: { status: 'cancelled', cancelReason: reason },
        notice: 'cancelled',
      }),
    );
  }

  async reschedule(
    tx: TenantTransaction,
    command: Omit<Command, 'from'>,
    { date, time, reason, acknowledgeNonWorkingDay }: RescheduleMeetingRequest,
  ): Promise<MeetingDetail> {
    const from = ['scheduled', 'agenda_issued'] as const;
    return this.command(tx, { ...command, from }, async (tx, meeting) => {
      const { timeZone } = await this.settings.find(tx, meeting.projectId);
      if (date < siteDate(this.now(), timeZone)) {
        throw invalid('body.date', 'must not be before today on site');
      }
      const calendar = await this.calendar.forTenant(tx);
      if (!calendar.isWorkingDay(civilDate(date)) && !acknowledgeNonWorkingDay) {
        throw invalid('body.acknowledgeNonWorkingDay', 'is needed: the day is not a working day');
      }
      const scheduledAt = siteInstant(date, time);
      return {
        action: 'meeting.rescheduled',
        // The same moment again only accepts a non-working date: nobody's diary changes.
        ...(scheduledAt.getTime() === meeting.scheduledAt.getTime()
          ? {}
          : { notice: 'rescheduled' as const }),
        audit: { after: { reason } },
        values: { occurrenceDate: date, scheduledAt, needsMove: false },
      };
    });
  }

  /** The attendance `PUT`: no key, so it opens its own transaction. */
  async putAttendance(
    command: Omit<Command, 'from'>,
    input: RecordAttendanceRequest,
  ): Promise<MeetingDetail> {
    const { principal, projectId } = command;
    const scope = { tenantId: principal.tenantId, projectId, partyOrgId: principal.orgId };
    return this.database.withScope(scope, (tx) => this.recordAttendance(tx, command, input));
  }

  /** Only the chair organisation, while it may write. Returns the meeting as it was read. */
  async assertMayChange(
    tx: TenantTransaction,
    { orgId }: Principal,
    projectId: string,
    meetingId: string,
  ): Promise<MeetingRow> {
    await assertProject(this.settings, tx, projectId);
    await assertMayWrite(tx, projectId, orgId);
    const seen = await this.meetings.meeting(tx, projectId, meetingId);
    if (seen === undefined) throw new ProjectNotFoundError();
    if (!(await this.meetings.originates(tx, 'meeting', meetingId, orgId))) {
      throw new NotChairError();
    }
    return seen;
  }

  /**
   * Every change to a meeting: the chair organisation's, in an allowed state, at the version the
   * caller read. A meeting that ends makes the next one of its series.
   */
  private async command(
    tx: TenantTransaction,
    { principal, projectId, meetingId, expectedVersion, from }: Command,
    apply: (tx: TenantTransaction, meeting: MeetingRow) => Promise<Outcome>,
  ): Promise<MeetingDetail> {
    const { userId } = principal;
    const seen = await this.assertMayChange(tx, principal, projectId, meetingId);
    // Locked only now: a row lock is an update to the database, which hides others' rows.
    // The series first, then the meeting, as ending a series does: neither waits on the other.
    await this.meetings.series(tx, seen.seriesId, { lock: true });
    const meeting = await this.meetings.meeting(tx, projectId, meetingId, { lock: true });
    if (meeting === undefined) throw new ProjectNotFoundError();
    if (!(from as readonly string[]).includes(meeting.status)) {
      throw new MeetingStateError(`The meeting is ${meeting.status}.`);
    }
    assertRowVersionMatches(expectedVersion, meeting.rowVersion);
    const { action, values, audit, notice } = await apply(tx, meeting);
    // Every command moves the version, so a stale screen is caught.
    await this.meetings.updateMeeting(tx, meeting.id, { ...values, updatedBy: userId });
    if (values?.status === 'held' || values?.status === 'cancelled') {
      await this.series.generateNext(tx, userId, meeting);
    }
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: userId,
      action,
      recordType: 'meeting',
      recordId: meeting.id,
      before: { ...meeting, ...audit?.before },
      after: { ...meeting, ...values, ...audit?.after },
    });
    const detail = await meetingDetail(this.meetings, tx, projectId, meeting.id);
    if (notice !== undefined) {
      await this.outbox.emit(tx, meetingChangedV1, {
        aggregateId: meeting.id,
        aggregateVersion: detail.meeting.rowVersion,
        projectId,
        actor: { type: 'user', id: userId },
        payload: {
          meeting_id: meeting.id,
          change: notice,
          scheduled_at: detail.meeting.scheduledAt.toISOString(),
          acting_org_id: principal.orgId,
        },
      });
    }
    return detail;
  }

  private async read<T>(
    caller: SiteCaller,
    projectId: string,
    query: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const scope = { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId };
    return this.database.withScope(scope, async (tx) => {
      await assertProject(this.settings, tx, projectId);
      await assertTakesPart(tx, projectId, caller.orgId);
      return query(tx);
    });
  }
}
