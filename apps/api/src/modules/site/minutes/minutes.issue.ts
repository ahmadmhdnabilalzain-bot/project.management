import { createHash, randomUUID } from 'node:crypto';
import type { MinuteItemInput } from '@pm/contracts';
import { type Permission, type Principal, ROLE_GRANTS, ROLE_IDS } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { siteDate } from '../weather/weather-days.js';
import type { MeetingRow, SeriesRow } from '../meetings/meeting.repository.js';
import {
  itemAudience,
  type MinutesCompanies,
  type MinutesRole,
  READS_ISSUED_MINUTES,
} from './domain/audience.js';
import { type CheckedItem, checkForIssue } from './domain/issue-rules.js';
import {
  type Company,
  companiesOf,
  expectsCopy,
  isReader,
  splitByStanding,
} from './domain/standing.js';
import { actingMainContractor } from '../../../platform/parties/acting-main-contractor.js';
import type { MinutesDependencies } from './minutes.service.js';

const rolesHolding = (permission: Permission): string[] =>
  ROLE_IDS.filter((role) => ROLE_GRANTS[role].permissions.includes(permission));

const actionPrefix = (series: SeriesRow): string => `A${series.numberingPrefix.slice(1)}`;

function actionRef(formatted: string, series: SeriesRow, chairCode: string): string {
  const cut = formatted.lastIndexOf('-');
  const project = formatted.slice(actionPrefix(series).length + 1, cut);
  return `ACT-${project}-${chairCode}-${series.code}${formatted.slice(cut)}`;
}

/**
 * Freezes the version and its attendance, numbers each action and gives every item to the
 * companies that read it. The caller has locked the draft and checked who asks.
 */
export class MinutesIssue {
  constructor(private readonly deps: MinutesDependencies) {}

  private async numberActions(
    tx: TenantTransaction,
    projectId: string,
    issuer: string,
    series: SeriesRow,
    count: number,
  ): Promise<string[]> {
    if (count === 0) return [];
    const chairCode = await this.deps.shortCodes.issue(tx, { projectId, organisationId: issuer });
    const numbers: string[] = [];
    for (let at = 0; at < count; at += 1) {
      const number = await this.deps.numbering.allocateNumber(tx, {
        projectId,
        series: actionPrefix(series),
      });
      numbers.push(actionRef(number.formatted, series, chairCode));
    }
    return numbers;
  }

  async publish(
    tx: TenantTransaction,
    principal: Principal,
    meeting: MeetingRow & { readonly heldAt: Date | null },
    series: SeriesRow,
    draft: readonly MinuteItemInput[],
  ): Promise<void> {
    if (meeting.heldAt === null) throw new Error('A held meeting has a time.');
    const { projectId } = meeting;
    const issuer = principal.orgId;
    const companies = companiesOf(await this.deps.minutes.places(tx, projectId));
    const attendees = await this.deps.meetings.attendees(tx, meeting.id);
    const came = attendees.filter(
      ({ attendance }) => attendance !== null && !attendance.startsWith('absent'),
    );
    const { timeZone } = await this.deps.settings.find(tx, projectId);
    const heldOn = siteDate(meeting.heldAt, timeZone);
    const items = checkForIssue(draft, {
      heldOn,
      issuer,
      companies,
      carrier: await actingMainContractor(tx, projectId, issuer),
      names: await this.deps.minutes.companyNames(tx, [...companies.keys()]),
      canAct: await this.deps.minutes.companiesWithRole(
        tx,
        projectId,
        rolesHolding('meeting_action:edit'),
      ),
      canCheck: await this.deps.minutes.companiesWithRole(
        tx,
        projectId,
        rolesHolding('meeting_action:close'),
      ),
      issuerUserId: principal.userId,
      checkers: await this.deps.minutes.seatsWithRole(
        tx,
        projectId,
        rolesHolding('meeting_action:close'),
      ),
      attended: new Set(
        came.flatMap(({ organisationId, userId }) =>
          userId === null ? [] : [`${organisationId} ${userId}`],
        ),
      ),
    });
    const invited = [...new Set(attendees.map((attendee) => attendee.organisationId))].filter(
      (id) => {
        const company = companies.get(id);
        return company !== undefined && expectsCopy(company);
      },
    );
    const readers = [...companies.values()]
      // A suspended reader stays in: it is named as held back and gets its copy once reinstated.
      .filter((c) => c.standing === 'active' || c.standing === 'suspended')
      .filter((c) => expectsCopy(c) && isReader(c, READS_ISSUED_MINUTES))
      .map((company) => company.organisationId);
    const audiences: MinutesCompanies = { issuer, invited, readers };

    // Numbers first: the numbering lock is taken before anything that audits.
    const acting = items.filter((item) => item.action !== null).length;
    const numbers = await this.numberActions(tx, projectId, issuer, series, acting);

    const keys = { tenantId: meeting.tenantId, projectId, ownerOrgId: issuer };
    const minutesId = randomUUID();
    await this.deps.minutes.insertMinutes(tx, {
      ...keys,
      id: minutesId,
      meetingId: meeting.id,
      versionNo: 1,
      meetingRef: meeting.ref,
      heldOn,
      titleEn: series.titleEn,
      titleAr: series.titleAr,
      issuedBy: principal.userId,
    });
    const meant = items.map((item) => ({
      item,
      audience: itemAudience(
        { visibility: item.visibility, tagged: item.taggedOrganisationIds, action: item.action },
        audiences,
      ),
    }));
    // A suspended or removed company never stops the issue: it is given nothing and named.
    const { given, withheld } = splitByStanding(
      [...invited, ...readers, ...meant.flatMap(({ audience }) => [...audience.keys()])].filter(
        (orgId) => orgId !== issuer,
      ),
      companies,
    );
    const header = new Map<string, MinutesRole>([...given].map((orgId) => [orgId, 'copy']));
    await this.share(tx, principal, 'meeting_minutes', minutesId, issuer, header);
    await this.deps.minutes.insertNoCopies(
      tx,
      withheld.map((company) => ({ ...keys, ...company, id: randomUUID(), minutesId })),
    );
    const perItem = meant.map(({ item, audience }) => ({
      item,
      audience: new Map([...audience].filter(([orgId]) => given.has(orgId))),
    }));

    const names = await this.deps.minutes.personNames(
      tx,
      attendees.flatMap((attendee) => (attendee.userId === null ? [] : [attendee.userId])),
    );
    await this.deps.minutes.insertAttendees(
      tx,
      attendees.map((attendee) => ({
        ...keys,
        id: randomUUID(),
        minutesId,
        organisationId: attendee.organisationId,
        personName: attendee.userId === null ? null : (names.get(attendee.userId) ?? null),
        attendance: attendee.attendance ?? 'absent',
      })),
    );

    for (const [seq, { item, audience }] of perItem.entries()) {
      const actionId = item.action === null ? null : randomUUID();
      if (actionId !== null && item.action !== null) {
        const ref = numbers.shift();
        if (ref === undefined) throw new Error('An action has no number.');
        const { assignee, forCompany, personId, dueOn, checker, checkerUserId, checkOn } =
          item.action;
        await this.deps.minutes.insertAction(tx, {
          ...keys,
          id: actionId,
          ref,
          seriesId: series.id,
          meetingId: meeting.id,
          itemKey: item.itemKey,
          textEn: item.textEn,
          textAr: item.textAr,
          assigneeOrgId: assignee,
          forOrgId: forCompany,
          assigneeUserId: personId,
          assigneeName: personId === null ? null : (names.get(personId) ?? null),
          dueOn,
          checkOrgId: checker,
          checkerUserId,
          checkOn,
          hasCost: item.hasCost,
          createdBy: principal.userId,
        });
        await this.share(tx, principal, 'meeting_action', actionId, issuer, audience);
      }
      await this.insertItem(tx, keys, minutesId, seq + 1, item, actionId);
      await this.share(
        tx,
        principal,
        'minutes_item',
        this.itemId(minutesId, item.itemKey),
        issuer,
        audience,
      );
    }

    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'minutes.issued',
      recordType: 'meeting_minutes',
      recordId: minutesId,
      after: { meetingId: meeting.id, heldOn, items },
    });
  }

  /**
   * The copy a company could not be given when the minutes were issued: the same grants, for the
   * items, actions and header it would have had then.
   */
  async giveCopy(
    tx: TenantTransaction,
    principal: Principal,
    minutesId: string,
    company: Company,
  ): Promise<void> {
    const orgId = company.organisationId;
    const attendees = await this.deps.minutes.attendees(tx, minutesId);
    const audiences: MinutesCompanies = {
      issuer: principal.orgId,
      invited: attendees.some((attendee) => attendee.organisationId === orgId) ? [orgId] : [],
      readers: isReader(company, READS_ISSUED_MINUTES) ? [orgId] : [],
    };
    await this.give(tx, principal, 'meeting_minutes', minutesId, orgId, 'copy');
    for (const item of await this.deps.minutes.items(tx, minutesId)) {
      const [action] = await this.deps.minutes.actions(
        tx,
        item.actionId === null ? [] : [item.actionId],
      );
      const role = itemAudience(
        {
          visibility: item.visibility as MinuteItemInput['visibility'],
          tagged: item.taggedOrgIds,
          action: action ? { assignee: action.assigneeOrgId, checker: action.checkOrgId } : null,
        },
        audiences,
      ).get(orgId);
      if (role === undefined) continue;
      await this.give(tx, principal, 'minutes_item', item.id, orgId, role);
      if (action) await this.give(tx, principal, 'meeting_action', action.id, orgId, role);
    }
  }

  private async give(
    tx: TenantTransaction,
    { userId }: Principal,
    recordType: 'meeting_minutes' | 'minutes_item' | 'meeting_action',
    recordId: string,
    orgId: string,
    grantRole: MinutesRole,
  ): Promise<void> {
    await this.deps.grants.grant(tx, { userId }, { recordType, recordId, orgId, grantRole });
  }

  /** The row id of an item: fixed by its version and key, so the grant names what was inserted. */
  private itemId(minutesId: string, itemKey: string): string {
    const hex = createHash('sha256').update(`${minutesId} ${itemKey}`).digest('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  }

  private async insertItem(
    tx: TenantTransaction,
    keys: { tenantId: string; projectId: string; ownerOrgId: string },
    minutesId: string,
    seq: number,
    item: CheckedItem,
    actionId: string | null,
  ): Promise<void> {
    await this.deps.minutes.insertItem(tx, {
      ...keys,
      id: this.itemId(minutesId, item.itemKey),
      minutesId,
      itemKey: item.itemKey,
      seq,
      kind: item.kind,
      textEn: item.textEn,
      textAr: item.textAr,
      decidedByPartyClass: item.decidedByPartyClass,
      contractualFlag: item.contractualFlag,
      visibility: item.visibility,
      hasCost: item.hasCost,
      taggedOrgIds: item.taggedOrganisationIds,
      actionId,
    });
  }

  /** The originator first: until it exists the company cannot read what it just wrote. */
  private async share(
    tx: TenantTransaction,
    { userId }: Principal,
    recordType: 'meeting_minutes' | 'minutes_item' | 'meeting_action',
    recordId: string,
    issuer: string,
    audience: ReadonlyMap<string, MinutesRole>,
  ): Promise<void> {
    const actor = { userId };
    await this.deps.grants.grant(tx, actor, {
      recordType,
      recordId,
      orgId: issuer,
      grantRole: 'originator',
    });
    for (const [orgId, grantRole] of audience) {
      await this.deps.grants.grant(tx, actor, { recordType, recordId, orgId, grantRole });
    }
  }
}
