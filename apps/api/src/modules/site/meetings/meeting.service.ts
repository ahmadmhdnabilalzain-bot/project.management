import { randomUUID } from 'node:crypto';
import type {
  AddAgendaItemRequest,
  CancelMeetingRequest,
  CreateMeetingSeriesRequest,
  ListMeetingsQuery,
  MeetingStatus,
  RecordAttendanceRequest,
  RescheduleMeetingRequest,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { type CalendarService, civilDate } from '../../../platform/calendar/index.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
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
import {
  grantedInvitees,
  type MeetingGenerator,
  newNumberingPrefix,
  siteInstant,
} from './meeting-generator.js';
import type {
  AgendaItemRow,
  AttendeeRow,
  MeetingRepository,
  MeetingRow,
  SeriesRow,
} from './meeting.repository.js';
import { nextOccurrence, parseRecurrence } from './recurrence.js';

export interface MeetingDetail {
  readonly meeting: MeetingRow;
  readonly series: Pick<SeriesRow, 'titleEn' | 'titleAr' | 'durationMin'>;
  readonly agenda: readonly AgendaItemRow[];
  readonly attendees: readonly AttendeeRow[];
}

const MAX_LISTED_MEETINGS = 1_000;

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
}

interface Invitee {
  readonly organisationId: string;
  readonly userId: string | null;
}

const peopleOf = (invitees: readonly Invitee[]): readonly string[] =>
  invitees.flatMap(({ userId }) => (userId === null ? [] : [userId]));

const isMember = (members: ReadonlySet<string>, { organisationId, userId }: Invitee): boolean =>
  userId === null || members.has(`${organisationId} ${userId}`);

/** Meeting series and meetings (design 03 sections 2.5, 2.6 and 3.3). */
export class MeetingService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly meetings: MeetingRepository,
    private readonly generator: MeetingGenerator,
    private readonly settings: Pick<SiteSettingsRepository, 'find' | 'projectExists'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly logger: Pick<PinoLogger, 'info'>,
    private readonly calendar: Pick<CalendarService, 'forTenant'>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The caller's organisation chairs the series. Its first meeting is created with it. */
  async createSeries(
    principal: Principal,
    projectId: string,
    request: CreateMeetingSeriesRequest,
  ): Promise<MeetingDetail> {
    const { tenantId, orgId, userId } = principal;
    const scope = { tenantId, projectId, partyOrgId: orgId };
    const detail = await this.database.withScope(scope, async (tx) => {
      await this.assertProject(tx, projectId);
      await assertMayWrite(tx, projectId, orgId);
      const { timeZone } = await this.settings.find(tx, projectId);
      if (request.firstDate < siteDate(this.now(), timeZone)) {
        throw invalid('body.firstDate', 'must not be before today on site');
      }
      const participants = await this.meetings.participantsOf(
        tx,
        projectId,
        request.invitees.map((invitee) => invitee.organisationId),
      );
      const unknown = request.invitees.findIndex(
        (invitee) => !participants.has(invitee.organisationId),
      );
      if (unknown >= 0) {
        throw invalid(`body.invitees.${unknown}.organisationId`, 'is not on this project');
      }
      const stranger = await this.firstStranger(tx, request.invitees);
      if (stranger >= 0) {
        throw invalid(`body.invitees.${stranger}.userId`, 'is not a person of that organisation');
      }
      if (await this.meetings.codeTaken(tx, projectId, orgId, request.code)) {
        throw invalid('body.code', 'is already used by your organisation on this project');
      }
      const numberingPrefix = newNumberingPrefix();
      const number = await this.generator.allocate(tx, projectId, {
        code: request.code,
        numberingPrefix,
      });
      const id = randomUUID();
      const { invitees, time, ...fields } = request;
      await this.meetings.insertSeries(tx, {
        ...fields,
        id,
        numberingPrefix,
        tenantId,
        projectId,
        ownerOrgId: orgId,
        defaultTime: time,
        createdBy: userId,
        updatedBy: userId,
      });
      await this.generator.grantRecord(
        tx,
        userId,
        { recordType: 'meeting_series', recordId: id, chairOrgId: orgId },
        grantedInvitees(invitees, participants, orgId),
      );
      await this.meetings.insertInvitees(
        tx,
        invitees.map((invitee) => ({
          ...invitee,
          tenantId,
          projectId,
          ownerOrgId: orgId,
          recordId: id,
        })),
      );
      const series = await this.seriesOf(tx, id);
      const meetingId = await this.generator.create(
        tx,
        userId,
        series,
        request.firstDate,
        number,
        await this.meetings.invitees(tx, id),
        participants,
      );
      await this.audit.record(tx, {
        actorType: 'user',
        actorId: userId,
        action: 'meeting_series.created',
        recordType: 'meeting_series',
        recordId: id,
        after: series,
      });
      return this.detail(tx, projectId, meetingId);
    });
    this.logger.info({ projectId, meetingId: detail.meeting.id }, 'Meeting series created');
    return detail;
  }

  async get(caller: SiteCaller, projectId: string, meetingId: string): Promise<MeetingDetail> {
    return this.read(caller, projectId, (tx) => this.detail(tx, projectId, meetingId));
  }

  async list(
    caller: SiteCaller,
    projectId: string,
    query: ListMeetingsQuery,
  ): Promise<readonly MeetingRow[]> {
    return this.read(caller, projectId, async (tx) => {
      const rows = await this.meetings.list(tx, projectId, query, MAX_LISTED_MEETINGS + 1);
      // Never answer from part of the record.
      if (rows.length > MAX_LISTED_MEETINGS) {
        throw new RangeError('Too many meetings for one answer; narrow the period.');
      }
      return rows;
    });
  }

  async addAgendaItem(
    command: Omit<Command, 'from'>,
    item: AddAgendaItemRequest,
  ): Promise<MeetingDetail> {
    return this.command({ ...command, from: ['scheduled'] }, async (tx, meeting) => {
      const { userId } = command.principal;
      const agenda = await this.meetings.agenda(tx, meeting.id);
      const id = randomUUID();
      const { tenantId, projectId, ownerOrgId } = meeting;
      await this.meetings.insertAgendaItem(tx, {
        ...item,
        id,
        tenantId,
        projectId,
        ownerOrgId,
        meetingId: meeting.id,
        seq: (agenda.at(-1)?.seq ?? 0) + 1,
        createdBy: userId,
        updatedBy: userId,
      });
      // Only the chair until the agenda is issued.
      await this.generator.grantRecord(
        tx,
        userId,
        { recordType: 'agenda_item', recordId: id, chairOrgId: ownerOrgId },
        [],
      );
      return { action: 'meeting.agenda_item_added' };
    });
  }

  async issueAgenda(command: Omit<Command, 'from'>): Promise<MeetingDetail> {
    return this.command({ ...command, from: ['scheduled'] }, async (tx, meeting) => {
      const agenda = await this.meetings.agenda(tx, meeting.id);
      if (agenda.length === 0) throw new MeetingStateError('The agenda has no item yet.');
      const { invitees, participants } = await this.inviteesOf(tx, meeting);
      const addressees = grantedInvitees(invitees, participants, meeting.ownerOrgId);
      for (const item of agenda) {
        await this.generator.grantRecord(
          tx,
          command.principal.userId,
          { recordType: 'agenda_item', recordId: item.id, chairOrgId: meeting.ownerOrgId },
          addressees,
        );
      }
      return { action: 'meeting.agenda_issued', values: { status: 'agenda_issued' } };
    });
  }

  async open(command: Omit<Command, 'from'>): Promise<MeetingDetail> {
    return this.command({ ...command, from: ['agenda_issued'] }, () =>
      Promise.resolve({
        action: 'meeting.opened',
        values: { status: 'in_progress' },
      }),
    );
  }

  async recordAttendance(
    command: Omit<Command, 'from'>,
    { entries }: RecordAttendanceRequest,
  ): Promise<MeetingDetail> {
    const from = ['in_progress', 'held'] as const;
    return this.command({ ...command, from }, async (tx, meeting) => {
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

  async close(command: Omit<Command, 'from'>): Promise<MeetingDetail> {
    return this.command({ ...command, from: ['in_progress'] }, async (tx, meeting) => {
      const attendees = await this.meetings.attendees(tx, meeting.id);
      if (attendees.some((attendee) => attendee.attendance === null)) {
        throw new AttendanceIncompleteError();
      }
      return { action: 'meeting.held', values: { status: 'held', heldAt: this.now() } };
    });
  }

  async cancel(
    command: Omit<Command, 'from'>,
    { reason }: CancelMeetingRequest,
  ): Promise<MeetingDetail> {
    const from = ['scheduled', 'agenda_issued'] as const;
    return this.command({ ...command, from }, () =>
      Promise.resolve({
        action: 'meeting.cancelled',
        values: { status: 'cancelled', cancelReason: reason },
      }),
    );
  }

  async reschedule(
    command: Omit<Command, 'from'>,
    { date, time, reason, acknowledgeNonWorkingDay }: RescheduleMeetingRequest,
  ): Promise<MeetingDetail> {
    const from = ['scheduled', 'agenda_issued'] as const;
    return this.command({ ...command, from }, async (tx, meeting) => {
      const { timeZone } = await this.settings.find(tx, meeting.projectId);
      if (date < siteDate(this.now(), timeZone)) {
        throw invalid('body.date', 'must not be before today on site');
      }
      const calendar = await this.calendar.forTenant(tx);
      if (!calendar.isWorkingDay(civilDate(date)) && !acknowledgeNonWorkingDay) {
        throw invalid('body.acknowledgeNonWorkingDay', 'is needed: the day is not a working day');
      }
      return {
        action: 'meeting.rescheduled',
        audit: { after: { reason } },
        values: { occurrenceDate: date, scheduledAt: siteInstant(date, time), needsMove: false },
      };
    });
  }

  /**
   * Every change to a meeting: the chair organisation's, in an allowed state, at the version the
   * caller read. A meeting that ends makes the next one of its series.
   */
  private async command(
    { principal, projectId, meetingId, expectedVersion, from }: Command,
    apply: (tx: TenantTransaction, meeting: MeetingRow) => Promise<Outcome>,
  ): Promise<MeetingDetail> {
    const { tenantId, orgId, userId } = principal;
    const scope = { tenantId, projectId, partyOrgId: orgId };
    return this.database.withScope(scope, async (tx) => {
      await this.assertProject(tx, projectId);
      await assertMayWrite(tx, projectId, orgId);
      const seen = await this.meetings.meeting(tx, projectId, meetingId);
      if (seen === undefined) throw new ProjectNotFoundError();
      if (seen.ownerOrgId !== orgId) throw new NotChairError();
      // Locked only now: a row lock is an update to the database, which hides others' rows.
      const meeting = await this.meetings.meeting(tx, projectId, meetingId, { lock: true });
      if (meeting === undefined) throw new ProjectNotFoundError();
      if (!(from as readonly string[]).includes(meeting.status)) {
        throw new MeetingStateError(`The meeting is ${meeting.status}.`);
      }
      assertRowVersionMatches(expectedVersion, meeting.rowVersion);
      const { action, values, audit } = await apply(tx, meeting);
      // Every command moves the version, so a stale screen is caught.
      await this.meetings.updateMeeting(tx, meeting.id, { ...values, updatedBy: userId });
      if (values?.status === 'held' || values?.status === 'cancelled') {
        await this.generateNext(tx, userId, meeting);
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
      return this.detail(tx, projectId, meeting.id);
    });
  }

  /** The next occurrence, unless one already stands ahead or the series does not repeat. */
  private async generateNext(
    tx: TenantTransaction,
    userId: string,
    ended: MeetingRow,
  ): Promise<void> {
    const series = await this.meetings.series(tx, ended.seriesId, { lock: true });
    if (series === undefined) throw new Error('A meeting has no series.');
    if (series.recurrenceRrule === null || series.status !== 'active') return;
    const { timeZone } = await this.settings.find(tx, ended.projectId);
    const today = siteDate(this.now(), timeZone);
    if (await this.meetings.hasUpcoming(tx, series.id, today)) return;
    const last = (await this.meetings.lastDate(tx, series.id)) ?? series.firstDate;
    const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
    const date = nextOccurrence(
      civilDate(series.firstDate),
      parseRecurrence(series.recurrenceRrule),
      civilDate(last > yesterday ? last : yesterday),
    );
    const number = await this.generator.allocate(tx, series.projectId, series);
    const { invitees, participants } = await this.inviteesOf(tx, ended);
    await this.generator.create(tx, userId, series, date, number, invitees, participants);
  }

  /** The first invitee naming a person who is not a member of the organisation, or -1. */
  private async firstStranger(
    tx: TenantTransaction,
    invitees: readonly Invitee[],
  ): Promise<number> {
    const members = await this.meetings.activeMembers(tx, peopleOf(invitees));
    return invitees.findIndex((invitee) => !isMember(members, invitee));
  }

  private async inviteesOf(tx: TenantTransaction, meeting: MeetingRow) {
    const invitees = await this.meetings.invitees(tx, meeting.seriesId);
    const participants = await this.meetings.participantsOf(
      tx,
      meeting.projectId,
      invitees.map((invitee) => invitee.organisationId),
    );
    // A company, or a person, that has since left is not invited again.
    const members = await this.meetings.activeMembers(tx, peopleOf(invitees));
    return {
      invitees: invitees.filter(
        (invitee) => participants.has(invitee.organisationId) && isMember(members, invitee),
      ),
      participants,
    };
  }

  private async detail(
    tx: TenantTransaction,
    projectId: string,
    meetingId: string,
  ): Promise<MeetingDetail> {
    const meeting = await this.meetings.meeting(tx, projectId, meetingId);
    if (meeting === undefined) throw new ProjectNotFoundError();
    return {
      meeting,
      series: await this.seriesOf(tx, meeting.seriesId),
      agenda: await this.meetings.agenda(tx, meeting.id),
      attendees: await this.meetings.attendees(tx, meeting.id),
    };
  }

  private async seriesOf(tx: TenantTransaction, seriesId: string): Promise<SeriesRow> {
    const series = await this.meetings.series(tx, seriesId);
    if (series === undefined) throw new Error('A meeting is readable and its series is not.');
    return series;
  }

  private async read<T>(
    caller: SiteCaller,
    projectId: string,
    query: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const scope = { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId };
    return this.database.withScope(scope, async (tx) => {
      await this.assertProject(tx, projectId);
      await assertTakesPart(tx, projectId, caller.orgId);
      return query(tx);
    });
  }

  private async assertProject(tx: TenantTransaction, projectId: string): Promise<void> {
    if (!(await this.settings.projectExists(tx, projectId))) throw new ProjectNotFoundError();
  }
}

const invalid = (path: string, message: string): RequestValidationError =>
  new RequestValidationError([{ path, message }]);
