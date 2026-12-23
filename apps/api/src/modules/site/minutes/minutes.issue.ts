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
    const companies = await this.deps.minutes.companies(tx, projectId);
    const withLogin = companies.filter((company) => company.hasLogin);
    const active = new Set(withLogin.filter((c) => c.active).map((c) => c.organisationId));
    const attendees = await this.deps.meetings.attendees(tx, meeting.id);
    const came = attendees.filter(
      ({ attendance }) => attendance !== null && !attendance.startsWith('absent'),
    );
    const { timeZone } = await this.deps.settings.find(tx, projectId);
    const heldOn = siteDate(meeting.heldAt, timeZone);
    const items = checkForIssue(draft, {
      heldOn,
      issuer,
      active,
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
      readable: new Set(withLogin.map((company) => company.organisationId)),
      attended: new Set(
        came.flatMap(({ organisationId, userId }) =>
          userId === null ? [] : [`${organisationId} ${userId}`],
        ),
      ),
    });
    const invited = [...new Set(attendees.map((attendee) => attendee.organisationId))].filter(
      (id) => withLogin.some((company) => company.organisationId === id),
    );
    const readers = withLogin
      .filter((c) => c.active && (READS_ISSUED_MINUTES as readonly string[]).includes(c.partyType))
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
    const headerReaders = new Map<string, MinutesRole>();
    for (const orgId of [...invited, ...readers]) {
      if (orgId !== issuer) headerReaders.set(orgId, 'copy');
    }
    const perItem = items.map((item) => ({
      item,
      audience: itemAudience(
        { visibility: item.visibility, tagged: item.taggedOrganisationIds, action: item.action },
        audiences,
      ),
    }));
    for (const { audience } of perItem) {
      for (const orgId of audience.keys()) headerReaders.set(orgId, 'copy');
    }
    await this.share(tx, principal, 'meeting_minutes', minutesId, issuer, headerReaders);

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
        const { assignee, personId, dueOn, checker, checkOn } = item.action;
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
          assigneeUserId: personId,
          assigneeName: personId === null ? null : (names.get(personId) ?? null),
          dueOn,
          checkOrgId: checker,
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
