import { randomUUID } from 'node:crypto';
import type { CreateMeetingSeriesRequest } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { civilDate } from '../../../platform/calendar/index.js';
import type { Database } from '../../../platform/database/database.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { assertMayWrite } from '../site-access.js';
import { MeetingConflictError } from '../site.errors.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import { siteDate } from '../weather/weather-days.js';
import { type MeetingGenerator, newNumberingPrefix } from './meeting-generator.js';
import {
  assertProject,
  invalid,
  type MeetingDetail,
  meetingDetail,
  seriesOf,
} from './meeting-reader.js';
import type { MeetingRepository, MeetingRow } from './meeting.repository.js';
import { nextOccurrence, parseRecurrence } from './recurrence.js';

interface Invitee {
  readonly organisationId: string;
  readonly userId: string | null;
}

const peopleOf = (invitees: readonly Invitee[]): readonly string[] =>
  invitees.flatMap(({ userId }) => (userId === null ? [] : [userId]));

const isMember = (members: ReadonlySet<string>, { organisationId, userId }: Invitee): boolean =>
  userId === null || members.has(`${organisationId} ${userId}`);

const codeTaken = (cause?: unknown) =>
  new MeetingConflictError('Your organisation already uses this code on this project.', cause);

/** Meeting series and the generation of their meetings (design 03 sections 2.5 and 3.3). */
export class MeetingSeriesService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly meetings: MeetingRepository,
    private readonly generator: MeetingGenerator,
    private readonly settings: Pick<SiteSettingsRepository, 'find' | 'projectExists'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly logger: Pick<PinoLogger, 'info'>,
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
    const detail = await this.database
      .withScope(scope, async (tx) => {
        await assertProject(this.settings, tx, projectId);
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
          throw codeTaken();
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
        return meetingDetail(this.meetings, tx, projectId, meetingId);
      })
      .catch((error: unknown) => {
        // Two requests at once both passed the check above; the database kept one.
        if (!isUniqueViolation(error, 'meeting_series_code_uq')) throw error;
        throw codeTaken(error);
      });
    this.logger.info({ projectId, meetingId: detail.meeting.id }, 'Meeting series created');
    return detail;
  }

  /** The next occurrence, unless one already stands ahead or the series does not repeat. */
  async generateNext(tx: TenantTransaction, userId: string, ended: MeetingRow): Promise<void> {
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

  async inviteesOf(tx: TenantTransaction, meeting: MeetingRow) {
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
