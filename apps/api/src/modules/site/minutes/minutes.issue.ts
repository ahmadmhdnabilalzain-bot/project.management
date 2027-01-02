import { createHash, randomUUID } from 'node:crypto';
import type { MinuteItemInput } from '@pm/contracts';
import type { Principal } from '@pm/policy';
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
import { type Company, expectsCopy, isReader, splitByStanding } from './domain/standing.js';
import { reconcile } from './domain/live-actions.js';
import { issueFacts } from './issue-facts.js';
import { LiveActions } from './live-actions.js';
import type { MinutesDependencies } from './minutes.service.js';

/**
 * Freezes the version and its attendance, numbers each action and gives every item to the
 * companies that read it. The caller has locked the draft and checked who asks.
 */
export class MinutesIssue {
  private readonly actions: LiveActions;

  constructor(private readonly deps: MinutesDependencies) {
    this.actions = new LiveActions(deps);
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
    const { timeZone } = await this.deps.settings.find(tx, projectId);
    const heldOn = siteDate(meeting.heldAt, timeZone);
    const { facts, attendees } = await issueFacts(this.deps, tx, principal, meeting, heldOn);
    const { companies } = facts;
    const items = checkForIssue(draft, facts);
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

    // What is live already keeps its number. Numbers first: their lock comes before any audit.
    const live = await this.deps.actions.liveOfMeeting(tx, meeting.id);
    const { kept, dropped } = reconcile(live, items);
    const writing = { principal, meeting, series };
    const unnumbered = items.filter((item) => item.action !== null && !kept.has(item.itemKey));
    const numbers = await this.actions.numbers(tx, writing, unnumbered.length);
    // A dropped line first leaves its place to the action that replaces it.
    for (const action of dropped) {
      const isStillAsked = items.some(
        (item) =>
          item.action !== null && item.itemKey.toLowerCase() === action.itemKey.toLowerCase(),
      );
      await this.actions.cancel(tx, writing, action, { isStillAsked });
    }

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
      let actionId: string | null = null;
      if (item.action !== null) {
        const asked = { ...item, action: item.action };
        const existing = kept.get(item.itemKey);
        if (existing !== undefined) {
          await this.actions.confirm(tx, writing, existing, asked);
          actionId = existing.id;
        } else {
          const ref = numbers.shift();
          if (ref === undefined) throw new Error('An action has no number.');
          actionId = await this.actions.insert(tx, writing, asked, ref);
        }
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
