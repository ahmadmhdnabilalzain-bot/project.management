import { createHash, randomUUID } from 'node:crypto';
import type {
  IssuedMinutesResponse,
  MeetingMinutesResponse,
  MinuteItemInput,
  MinutesCommand,
  PutMinutesDraftRequest,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { RecordGrantService } from '../../../platform/grants/index.js';
import type { NumberingService, PartyShortCodes } from '../../../platform/numbering/index.js';
import { assertMayWrite, assertTakesPart } from '../site-access.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import type { SiteCaller } from '../site-settings.service.js';
import {
  MeetingConflictError,
  MeetingStateError,
  NotMinutesIssuerError,
  ProjectNotFoundError,
} from '../site.errors.js';
import { siteDate } from '../weather/weather-days.js';
import { assertProject } from '../meetings/meeting-reader.js';
import type { MeetingRepository, MeetingRow, SeriesRow } from '../meetings/meeting.repository.js';
import {
  itemAudience,
  type MinutesCompanies,
  type MinutesRole,
  READS_ISSUED_MINUTES,
} from './domain/audience.js';
import { type CheckedItem, checkForIssue } from './domain/issue-rules.js';
import { mayIssueMinutes, mayWriteMinutes } from './minutes.access.js';
import type { ActionRow, MinutesRepository, MinutesRow } from './minutes.repository.js';

export interface MinutesDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly minutes: MinutesRepository;
  readonly meetings: MeetingRepository;
  readonly settings: Pick<SiteSettingsRepository, 'find' | 'projectExists'>;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly shortCodes: Pick<PartyShortCodes, 'issue'>;
  readonly audit: Pick<AuditWriter, 'record'>;
}

export interface MinutesTarget {
  readonly principal: Principal;
  readonly projectId: string;
  readonly meetingId: string;
}

interface Writable {
  readonly meeting: MeetingRow;
  readonly series: SeriesRow;
}

/** The states in which the meeting's minutes may be written; they are issued once it is held. */
const WRITABLE_IN = ['in_progress', 'held'] as const;
const isWritableIn = (status: string): boolean =>
  (WRITABLE_IN as readonly string[]).includes(status);

/** `ACT-<project>-<chair>-<series>-<seq>`, counted per series so that no number tells of others. */
const actionPrefix = (series: SeriesRow): string => `A${series.numberingPrefix.slice(1)}`;

function actionRef(formatted: string, series: SeriesRow, chairCode: string): string {
  const cut = formatted.lastIndexOf('-');
  const project = formatted.slice(actionPrefix(series).length + 1, cut);
  return `ACT-${project}-${chairCode}-${series.code}${formatted.slice(cut)}`;
}

/** The minutes of one meeting: the issuing company's draft, and what it issued. */
export class MinutesService {
  constructor(private readonly deps: MinutesDependencies) {}

  async page(caller: SiteCaller & Principal, projectId: string, meetingId: string) {
    const scope = { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId };
    return this.deps.database.withScope(scope, (tx) =>
      this.read(tx, { principal: caller, projectId, meetingId }),
    );
  }

  async byId(
    caller: SiteCaller,
    projectId: string,
    minutesId: string,
  ): Promise<IssuedMinutesResponse> {
    const scope = { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId };
    return this.deps.database.withScope(scope, async (tx) => {
      await assertProject(this.deps.settings, tx, projectId);
      await assertTakesPart(tx, projectId, caller.orgId);
      const row = await this.deps.minutes.issued(tx, projectId, { minutesId });
      if (row === undefined) throw new ProjectNotFoundError();
      return this.present(tx, row);
    });
  }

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

  /** Only the company that runs the series, while it may write, on a meeting it can see. */
  async assertMayChange(tx: TenantTransaction, target: MinutesTarget): Promise<Writable> {
    const { principal, projectId, meetingId } = target;
    await assertProject(this.deps.settings, tx, projectId);
    await assertMayWrite(tx, projectId, principal.orgId);
    const meeting = await this.deps.meetings.meeting(tx, projectId, meetingId);
    if (meeting === undefined) throw new ProjectNotFoundError();
    if (!(await this.deps.meetings.originates(tx, meeting.seriesId, principal.orgId))) {
      throw new NotMinutesIssuerError();
    }
    const series = await this.deps.meetings.series(tx, meeting.seriesId);
    if (series === undefined) throw new Error('A meeting is readable and its series is not.');
    return { meeting, series };
  }

  async start(tx: TenantTransaction, target: MinutesTarget): Promise<MeetingMinutesResponse> {
    const { meeting } = await this.assertMayChange(tx, target);
    if (!isWritableIn(meeting.status)) {
      throw new MeetingStateError(`The meeting is ${meeting.status}.`);
    }
    await this.assertNotIssued(tx, target);
    const { principal } = target;
    const id = randomUUID();
    const started = await this.deps.minutes.insertDraft(tx, {
      id,
      tenantId: meeting.tenantId,
      projectId: meeting.projectId,
      ownerOrgId: principal.orgId,
      meetingId: meeting.id,
      items: [],
      createdBy: principal.userId,
      updatedBy: principal.userId,
    });
    if (!started) throw new MeetingConflictError('The minutes are already started.');
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'minutes.started',
      recordType: 'meeting',
      recordId: meeting.id,
      after: { draftId: id },
    });
    return this.read(tx, target);
  }

  /** The draft `PUT`: no key, so it opens its own transaction. */
  async put(
    target: MinutesTarget,
    expectedVersion: number,
    { items }: PutMinutesDraftRequest,
  ): Promise<MeetingMinutesResponse> {
    const { principal, projectId } = target;
    const scope = { tenantId: principal.tenantId, projectId, partyOrgId: principal.orgId };
    return this.deps.database.withScope(scope, async (tx) => {
      const { meeting } = await this.assertMayChange(tx, target);
      await this.assertNotIssued(tx, target);
      const draft = await this.deps.minutes.draft(tx, meeting.id, { lock: true });
      if (draft === undefined) throw new ProjectNotFoundError();
      assertRowVersionMatches(expectedVersion, draft.rowVersion);
      await this.deps.minutes.saveDraft(tx, draft.id, items, principal.userId);
      await this.deps.audit.record(tx, {
        actorType: 'user',
        actorId: principal.userId,
        action: 'minutes.draft_saved',
        recordType: 'meeting',
        recordId: meeting.id,
        before: { items: draft.items },
        after: { items },
      });
      return this.read(tx, target);
    });
  }

  /**
   * One transaction: the version and its attendance are frozen, each action gets its number, and
   * every item is given to the companies that read it.
   */
  async issue(
    tx: TenantTransaction,
    target: MinutesTarget,
    expectedVersion: number,
  ): Promise<MeetingMinutesResponse> {
    const { principal, projectId } = target;
    const { meeting, series } = await this.assertMayChange(tx, target);
    const draft = await this.deps.minutes.draft(tx, meeting.id, { lock: true });
    // Read after the lock: a second issue waited for the first and now sees it.
    await this.assertNotIssued(tx, target);
    if (draft === undefined) throw new ProjectNotFoundError();
    assertRowVersionMatches(expectedVersion, draft.rowVersion);
    if (meeting.status !== 'held' || meeting.heldAt === null) {
      throw new MeetingStateError(
        `The meeting is ${meeting.status}: minutes follow once it is held.`,
      );
    }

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
    const items = checkForIssue(draft.items, {
      heldOn,
      issuer,
      active,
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
    return this.read(tx, target);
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

  private async assertNotIssued(tx: TenantTransaction, target: MinutesTarget): Promise<void> {
    const issued = await this.deps.minutes.issued(tx, target.projectId, {
      meetingId: target.meetingId,
    });
    if (issued !== undefined) throw new MeetingConflictError('The minutes are already issued.');
  }

  /** What the caller's company may read of one meeting's minutes, and what the person may do. */
  private async read(
    tx: TenantTransaction,
    { principal, projectId, meetingId }: MinutesTarget,
  ): Promise<MeetingMinutesResponse> {
    await assertProject(this.deps.settings, tx, projectId);
    const taking = await assertTakesPart(tx, projectId, principal.orgId);
    const meeting = await this.deps.meetings.meeting(tx, projectId, meetingId);
    if (meeting === undefined) throw new ProjectNotFoundError();
    const row = await this.deps.minutes.issued(tx, projectId, { meetingId });
    const writes =
      mayWriteMinutes(principal, projectId) &&
      (await this.deps.meetings.originates(tx, meeting.seriesId, principal.orgId));
    const draft =
      writes && row === undefined ? await this.deps.minutes.draft(tx, meetingId) : undefined;
    const actions: MinutesCommand[] = [];
    if (writes && taking.active && row === undefined && isWritableIn(meeting.status)) {
      actions.push(draft === undefined ? 'startDraft' : 'editDraft');
      if (draft && meeting.status === 'held' && mayIssueMinutes(principal, projectId)) {
        actions.push('issue');
      }
    }
    return {
      meetingId,
      draft: draft === undefined ? null : { rowVersion: draft.rowVersion, items: draft.items },
      issued: row === undefined ? null : await this.present(tx, row),
      actions,
    };
  }

  private async present(tx: TenantTransaction, row: MinutesRow): Promise<IssuedMinutesResponse> {
    const items = await this.deps.minutes.items(tx, row.id);
    const attendees = await this.deps.minutes.attendees(tx, row.id);
    const actions = new Map(
      (
        await this.deps.minutes.actions(
          tx,
          items.flatMap((item) => (item.actionId === null ? [] : [item.actionId])),
        )
      ).map((action) => [action.id, action]),
    );
    const names = await this.deps.minutes.companyNames(tx, [
      ...attendees.map((attendee) => attendee.organisationId),
      ...[...actions.values()].flatMap((a) => [a.assigneeOrgId, a.checkOrgId]),
    ]);
    const company = (id: string) => names.get(id) ?? { nameEn: '', nameAr: null };
    const action = (found: ActionRow) => ({
      id: found.id,
      ref: found.ref,
      meetingId: found.meetingId,
      textEn: found.textEn,
      textAr: found.textAr,
      organisationId: found.assigneeOrgId,
      organisationName: company(found.assigneeOrgId),
      personName: found.assigneeName,
      dueOn: found.dueOn,
      checkOrganisationId: found.checkOrgId,
      checkOrganisationName: company(found.checkOrgId),
      checkOn: found.checkOn,
      hasCost: found.hasCost,
      status: found.status as 'open',
    });
    return {
      id: row.id,
      meetingId: row.meetingId,
      meetingRef: row.meetingRef,
      heldOn: row.heldOn,
      titleEn: row.titleEn,
      titleAr: row.titleAr,
      versionNo: row.versionNo,
      status: 'issued_for_comment',
      issuedAt: row.issuedAt.toISOString(),
      attendees: attendees.map((attendee) => ({
        organisationId: attendee.organisationId,
        organisationName: company(attendee.organisationId),
        personName: attendee.personName,
        attendance: attendee.attendance as IssuedMinutesResponse['attendees'][number]['attendance'],
      })),
      items: items.map((item) => {
        const found = item.actionId === null ? undefined : actions.get(item.actionId);
        return {
          itemKey: item.itemKey,
          seq: item.seq,
          kind: item.kind as MinuteItemInput['kind'],
          textEn: item.textEn,
          textAr: item.textAr,
          decidedByPartyClass: item.decidedByPartyClass as MinuteItemInput['decidedByPartyClass'],
          contractualFlag: item.contractualFlag,
          visibility: item.visibility as MinuteItemInput['visibility'],
          hasCost: item.hasCost,
          action: found === undefined ? null : action(found),
        };
      }),
    };
  }
}
