import { randomUUID } from 'node:crypto';
import { meetingSeriesEndedV1, meetingSeriesInvitedV1 } from '@pm/contracts';
import type {
  CreateMeetingSeriesRequest,
  EndMeetingSeriesRequest,
  MeetingSeriesResponse,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { civilDate } from '../../../platform/calendar/index.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import { Outbox } from '../../../platform/events/outbox.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { assertMayWrite } from '../site-access.js';
import { MeetingConflictError, MeetingStateError, ProjectNotFoundError } from '../site.errors.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import { siteDate } from '../weather/weather-days.js';
import { type MadeBy, type MeetingGenerator, newNumberingPrefix } from './meeting-generator.js';
import {
  assertProject,
  invalid,
  type MeetingDetail,
  meetingDetail,
  seriesOf,
} from './meeting-reader.js';
import type { MeetingRepository, MeetingRow } from './meeting.repository.js';
import { nextOccurrence, parseRecurrence } from './recurrence.js';

type SeriesOfProject = Pick<MeetingRow, 'seriesId' | 'projectId'>;

interface Invitee {
  readonly organisationId: string;
  readonly userId: string | null;
}

const peopleOf = (invitees: readonly Invitee[]): readonly string[] =>
  invitees.flatMap(({ userId }) => (userId === null ? [] : [userId]));

const isMember = (members: ReadonlySet<string>, { organisationId, userId }: Invitee): boolean =>
  userId === null || members.has(`${organisationId} ${userId}`);

/** Meeting series and the generation of their meetings (design 03 sections 2.5 and 3.3). */
export class MeetingSeriesService {
  constructor(
    private readonly meetings: MeetingRepository,
    private readonly generator: MeetingGenerator,
    private readonly settings: Pick<SiteSettingsRepository, 'find' | 'projectExists'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly now: () => Date = () => new Date(),
    private readonly outbox: Pick<Outbox, 'emit'> = new Outbox(),
  ) {}

  /** The caller's organisation chairs the series. Its first meeting is created with it. */
  async createSeries(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
    request: CreateMeetingSeriesRequest,
  ): Promise<MeetingDetail> {
    const { tenantId, orgId, userId } = principal;
    await this.assertMayCreate(tx, projectId, orgId);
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
      throw MeetingConflictError.codeTaken();
    }
    const numberingPrefix = newNumberingPrefix();
    const number = await this.generator.allocate(tx, projectId, {
      code: request.code,
      numberingPrefix,
      ownerOrgId: orgId,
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
    // The originator only: the first meeting addresses the series to those it invites.
    await this.generator.grantRecord(
      tx,
      userId,
      { recordType: 'meeting_series', recordId: id, chairOrgId: orgId },
      [],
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
    const series = await seriesOf(this.meetings, tx, id);
    const meetingId = await this.generator.create(
      tx,
      userId,
      { ...series, chairOrgId: orgId },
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
    await this.outbox.emit(tx, meetingSeriesInvitedV1, {
      aggregateId: id,
      aggregateVersion: series.rowVersion,
      projectId,
      actor: { type: 'user', id: userId },
      payload: { series_id: id, acting_org_id: orgId },
    });
    return meetingDetail(this.meetings, tx, projectId, meetingId);
  }

  /** Only a company that takes part and may write starts a series. */
  async assertMayCreate(tx: TenantTransaction, projectId: string, orgId: string): Promise<void> {
    await assertProject(this.settings, tx, projectId);
    await assertMayWrite(tx, projectId, orgId);
  }

  /**
   * Whoever holds the originator grant runs the series: the chair, or after a hand-over the
   * company it was handed to (RULINGS section 21). Everyone else learns nothing.
   */
  async assertMayEnd(
    tx: TenantTransaction,
    { orgId }: Principal,
    projectId: string,
    seriesId: string,
  ): Promise<void> {
    await assertProject(this.settings, tx, projectId);
    await assertMayWrite(tx, projectId, orgId);
    const series = await this.meetings.series(tx, seriesId);
    if (series?.projectId !== projectId) throw new ProjectNotFoundError();
    if (!(await this.meetings.originates(tx, 'meeting_series', seriesId, orgId))) {
      throw new ProjectNotFoundError();
    }
  }

  /**
   * Ends the series for good: the meetings that have not started are cancelled with the same
   * reason, and none is generated. One in progress is left to be closed (design 03 section 3.3).
   */
  async end(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
    seriesId: string,
    expectedVersion: number,
    { reason }: EndMeetingSeriesRequest,
  ): Promise<MeetingSeriesResponse> {
    const { userId } = principal;
    await this.assertMayEnd(tx, principal, projectId, seriesId);
    // Before the meetings, the order every command on a meeting takes: one of two requests
    // waits here and then sees what the other did.
    const series = await this.meetings.series(tx, seriesId, { lock: true });
    if (series === undefined) throw new ProjectNotFoundError();
    if (series.status !== 'active') throw new MeetingStateError('The series has already ended.');
    assertRowVersionMatches(expectedVersion, series.rowVersion);
    const open = await this.meetings.notStarted(tx, seriesId);
    const cancelled = { status: 'cancelled', cancelReason: reason, updatedBy: userId };
    for (const meeting of open) {
      await this.meetings.updateMeeting(tx, meeting.id, cancelled);
      await this.audit.record(tx, {
        actorType: 'user',
        actorId: userId,
        action: 'meeting.cancelled',
        recordType: 'meeting',
        recordId: meeting.id,
        before: meeting,
        after: { ...meeting, ...cancelled },
      });
    }
    const rowVersion = await this.meetings.endSeries(tx, seriesId, reason, userId);
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: userId,
      action: 'meeting_series.ended',
      recordType: 'meeting_series',
      recordId: seriesId,
      before: series,
      after: { ...series, status: 'ended', endReason: reason, rowVersion },
    });
    await this.outbox.emit(tx, meetingSeriesEndedV1, {
      aggregateId: seriesId,
      aggregateVersion: rowVersion,
      projectId,
      actor: { type: 'user', id: userId },
      payload: { series_id: seriesId, acting_org_id: principal.orgId },
    });
    return {
      id: seriesId,
      status: 'ended',
      rowVersion,
      cancelledMeetingIds: open.map((meeting) => meeting.id),
    };
  }

  /**
   * The next occurrence, unless one already stands ahead or the series does not repeat. `ended`
   * names the series. Answers whether a meeting was made.
   */
  async generateNext(tx: TenantTransaction, by: MadeBy, ended: SeriesOfProject): Promise<boolean> {
    const series = await this.meetings.series(tx, ended.seriesId, { lock: true });
    if (series === undefined) throw new Error('A meeting has no series.');
    if (series.recurrenceRrule === null || series.status !== 'active') return false;
    const { timeZone } = await this.settings.find(tx, ended.projectId);
    const today = siteDate(this.now(), timeZone);
    if (await this.meetings.hasUpcoming(tx, series.id, today)) return false;
    const last = (await this.meetings.lastDate(tx, series.id)) ?? series.firstDate;
    const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
    const date = nextOccurrence(
      civilDate(series.firstDate),
      parseRecurrence(series.recurrenceRrule),
      civilDate(last > yesterday ? last : yesterday),
    );
    const number = await this.generator.allocate(tx, series.projectId, series);
    const { invitees, participants } = await this.inviteesOf(tx, ended);
    // The chair is whoever runs the series now: after a hand-over, not the company that made it.
    const chairOrgId = await this.meetings.chairOfSeries(tx, series);
    const chaired = { ...series, chairOrgId };
    await this.generator.create(tx, by, chaired, date, number, invitees, participants);
    return true;
  }

  /** The first invitee naming a person who is not a member of the organisation, or -1. */
  private async firstStranger(
    tx: TenantTransaction,
    invitees: readonly Invitee[],
  ): Promise<number> {
    const members = await this.meetings.activeMembers(tx, peopleOf(invitees));
    return invitees.findIndex((invitee) => !isMember(members, invitee));
  }

  async inviteesOf(tx: TenantTransaction, meeting: SeriesOfProject) {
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
}
