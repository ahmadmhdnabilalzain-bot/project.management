import type {
  ListMeetingsQuery,
  MeetingChoicesResponse,
  MeetingListResponse,
  MeetingPageResponse,
  MeetingStatus,
} from '@pm/contracts';
import { decide, type Permission, type Principal } from '@pm/policy';
import { type CalendarService, civilDate } from '../../../platform/calendar/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { assertMayWrite, assertTakesPart } from '../site-access.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import { meetingContext } from '../site.resource.js';
import { siteDate } from '../weather/weather-days.js';
import { meetingActions } from './meeting-actions.js';
import { assertProject, type MeetingDetail, meetingDetail } from './meeting-reader.js';
import type { CompanyName, MeetingScreenRepository } from './meeting-screen.repository.js';
import { toDetail, toMeeting } from './meeting-view.js';
import type { MeetingRepository, MeetingRow } from './meeting.repository.js';
import type { MeetingService } from './meeting.service.js';

const may = (principal: Principal, projectId: string, permission: Permission): boolean =>
  decide({ principal, permission, resource: meetingContext(principal, projectId) }).effect ===
  'allow';

const nameIn = (names: ReadonlyMap<string, CompanyName>, id: string): CompanyName => {
  const name = names.get(id);
  if (name === undefined) throw new Error('A meeting names a company that does not exist.');
  return name;
};

/**
 * What the meeting screens read (design 03 sections 4 and 7): the records as `MeetingService`
 * reads them, with the names to show and the actions the caller may take now.
 */
export class MeetingScreenService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly meetings: Pick<MeetingService, 'list'>,
    private readonly records: MeetingRepository,
    private readonly screens: MeetingScreenRepository,
    private readonly settings: Pick<SiteSettingsRepository, 'find' | 'projectExists'>,
    private readonly calendar: Pick<CalendarService, 'forTenant'>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async list(
    principal: Principal,
    projectId: string,
    query: ListMeetingsQuery,
  ): Promise<MeetingListResponse> {
    const { items, nextCursor } = await this.meetings.list(principal, projectId, query);
    return this.read(principal, projectId, async (tx) => {
      const titles = await this.screens.seriesTitles(
        tx,
        items.map((meeting) => meeting.seriesId),
      );
      const runnerOf = await this.runnerOf(tx, items);
      const companies = await this.screens.companyNames(tx, items.map(runnerOf));
      const isDayOff = await this.daysOff(tx);
      const { active } = await assertTakesPart(tx, projectId, principal.orgId);
      return {
        items: items.map((meeting) => ({
          ...toMeeting(meeting),
          titleEn: titles.get(meeting.seriesId)?.titleEn ?? null,
          titleAr: titles.get(meeting.seriesId)?.titleAr ?? null,
          chairName: nameIn(companies, runnerOf(meeting)),
          nonWorkingDay: isDayOff(meeting),
        })),
        nextCursor,
        canCreate: active && may(principal, projectId, 'meeting:create'),
      };
    });
  }

  async page(
    principal: Principal,
    projectId: string,
    meetingId: string,
  ): Promise<MeetingPageResponse> {
    return this.read(principal, projectId, async (tx) => {
      const detail = await meetingDetail(this.records, tx, projectId, meetingId);
      const isDayOff = await this.daysOff(tx);
      return {
        ...toDetail(detail),
        ...(await this.namesOf(tx, principal, detail)),
        nonWorkingDay: isDayOff(detail.meeting),
        actions: await this.actionsOf(tx, principal, detail),
      };
    });
  }

  /** For the form of a new series: only a company that may write is asked whom it invites. */
  async choices(principal: Principal, projectId: string): Promise<MeetingChoicesResponse> {
    const { orgId } = principal;
    return this.read(principal, projectId, async (tx) => {
      await assertMayWrite(tx, projectId, orgId);
      const { timeZone } = await this.settings.find(tx, projectId);
      const companies = await this.screens.companies(tx, projectId);
      return {
        today: siteDate(this.now(), timeZone),
        companies: companies.map((company) => ({
          ...company,
          isOwn: company.organisationId === orgId,
        })),
        people: [...(await this.screens.colleagues(tx, projectId, orgId))],
      };
    });
  }

  private async namesOf(tx: TenantTransaction, principal: Principal, detail: MeetingDetail) {
    const { meeting, attendees } = detail;
    const runner = (await this.runnerOf(tx, [meeting]))(meeting);
    const companies = await this.screens.companyNames(tx, [
      runner,
      ...attendees.map((attendee) => attendee.organisationId),
    ]);
    // Names of people stay inside their own company (RULINGS section 14).
    const own = attendees.flatMap(({ organisationId, userId }) =>
      organisationId === principal.orgId && userId !== null ? [userId] : [],
    );
    const people = await this.screens.names(tx, principal.orgId, own);
    return {
      chairName: nameIn(companies, runner),
      attendees: toDetail(detail).attendees.map((attendee) => {
        const isOwn = attendee.organisationId === principal.orgId;
        return {
          ...attendee,
          organisationName: nameIn(companies, attendee.organisationId),
          personName: isOwn && attendee.userId ? (people.get(attendee.userId) ?? null) : null,
          isCaller: isOwn && attendee.userId === principal.userId,
        };
      }),
    };
  }

  private async actionsOf(tx: TenantTransaction, principal: Principal, detail: MeetingDetail) {
    const { meeting, series, agenda } = detail;
    const { orgId } = principal;
    const { active } = await assertTakesPart(tx, meeting.projectId, orgId);
    return meetingActions({
      status: meeting.status as MeetingStatus,
      seriesActive: series.status === 'active',
      hasAgenda: agenda.length > 0,
      runsSeries: await this.records.originates(tx, 'meeting_series', meeting.seriesId, orgId),
      mayEdit: active && may(principal, meeting.projectId, 'meeting:edit'),
    });
  }

  private async runnerOf(tx: TenantTransaction, meetings: readonly MeetingRow[]) {
    const runners = await this.screens.runners(
      tx,
      meetings.map((meeting) => meeting.seriesId),
    );
    return (meeting: MeetingRow): string => runners.get(meeting.seriesId) ?? meeting.ownerOrgId;
  }

  /** Whether a meeting's date is a weekend or holiday of the tenant's calendar. */
  private async daysOff(tx: TenantTransaction): Promise<(meeting: MeetingRow) => boolean> {
    const calendar = await this.calendar.forTenant(tx);
    return (meeting) => !calendar.isWorkingDay(civilDate(meeting.occurrenceDate));
  }

  private async read<T>(
    principal: Principal,
    projectId: string,
    query: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const scope = { tenantId: principal.tenantId, projectId, partyOrgId: principal.orgId };
    return this.database.withScope(scope, async (tx) => {
      await assertProject(this.settings, tx, projectId);
      await assertTakesPart(tx, projectId, principal.orgId);
      return query(tx);
    });
  }
}
