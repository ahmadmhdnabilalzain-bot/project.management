import { randomUUID } from 'node:crypto';
import type {
  AssignActionNowRequest,
  IssuedMinutesResponse,
  LatestMinutesResponse,
  MeetingMinutesResponse,
  MinutesCommand,
  PutMinutesDraftRequest,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { Outbox } from '../../../platform/events/outbox.js';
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
import { toAction } from '../actions/action.view.js';
import type { ActionsRepository } from '../actions/actions.repository.js';
import { assertProject } from '../meetings/meeting-reader.js';
import type { MeetingRepository, MeetingRow, SeriesRow } from '../meetings/meeting.repository.js';
import { assignNow } from './assign-now.js';
import { LiveActions } from './live-actions.js';
import { mayIssueMinutes, mayWriteMinutes } from './minutes.access.js';
import { MinutesIssue } from './minutes.issue.js';
import { companiesOf, mayTakeCopy } from './domain/standing.js';
import type { MinutesRepository, MinutesRow } from './minutes.repository.js';
import { draftView } from './minutes.draft-view.js';
import { presentMinutes } from './minutes.view.js';

export interface MinutesDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly minutes: MinutesRepository;
  readonly meetings: MeetingRepository;
  readonly settings: Pick<SiteSettingsRepository, 'find' | 'projectExists'>;
  readonly grants: Pick<RecordGrantService, 'grant'>;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly shortCodes: Pick<PartyShortCodes, 'issue'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly actions: Pick<ActionsRepository, 'carried' | 'liveOfMeeting' | 'update' | 'addEvent'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly now: () => Date;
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

/** The minutes of one meeting: the issuing company's draft, and what it issued. */
export class MinutesService {
  private readonly issuer: MinutesIssue;

  constructor(private readonly deps: MinutesDependencies) {
    this.issuer = new MinutesIssue(deps);
  }

  async page(caller: SiteCaller & Principal, projectId: string, meetingId: string) {
    const scope = { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId };
    return this.deps.database.withScope(scope, (tx) =>
      this.read(tx, { principal: caller, projectId, meetingId }),
    );
  }

  async byId(
    caller: Principal,
    projectId: string,
    minutesId: string,
  ): Promise<IssuedMinutesResponse> {
    const scope = { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId };
    return this.deps.database.withScope(scope, async (tx) => {
      await assertProject(this.deps.settings, tx, projectId);
      await assertTakesPart(tx, projectId, caller.orgId);
      const row = await this.deps.minutes.issued(tx, projectId, { minutesId });
      if (row === undefined) throw new ProjectNotFoundError();
      return this.present(tx, caller, projectId, row);
    });
  }

  async latest(caller: Principal, projectId: string): Promise<LatestMinutesResponse> {
    const scope = { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId };
    return this.deps.database.withScope(scope, async (tx) => {
      await assertProject(this.deps.settings, tx, projectId);
      await assertTakesPart(tx, projectId, caller.orgId);
      const row = await this.deps.minutes.latest(tx, projectId);
      return { latest: row ? await this.present(tx, caller, projectId, row) : null };
    });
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

  /** The chair's action, live before the minutes are issued. Starts the draft if there is none. */
  async assignNow(
    tx: TenantTransaction,
    target: MinutesTarget,
    line: AssignActionNowRequest,
  ): Promise<void> {
    const writable = await this.assertMayChange(tx, target);
    const { meeting } = writable;
    await this.assertNotIssued(tx, target);
    const draft = await this.deps.minutes.draft(tx, meeting.id, { lock: true });
    // Refuses a meeting that has not begun; a draft exists only for one that has.
    const opened = draft === undefined ? await this.openDraft(tx, target) : undefined;
    // Read again after the lock: a line assigned while the minutes were issued is refused.
    await this.assertNotIssued(tx, target);
    // Draft, number, audit: the order every writer keeps, so no two of them deadlock.
    const writing = { principal: target.principal, ...writable };
    const [ref] = await new LiveActions(this.deps).numbers(tx, writing, 1);
    if (ref === undefined) throw new Error('An action has no number.');
    if (opened !== undefined) await this.auditStarted(tx, target, opened);
    await assignNow(this.deps, tx, writing, { line, ref });
  }

  async start(tx: TenantTransaction, target: MinutesTarget): Promise<void> {
    await this.auditStarted(tx, target, await this.openDraft(tx, target));
  }

  /** The empty draft. It audits nothing, so that a number can still be taken after it. */
  private async openDraft(tx: TenantTransaction, target: MinutesTarget): Promise<string> {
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
    return id;
  }

  private async auditStarted(
    tx: TenantTransaction,
    { principal, meetingId }: MinutesTarget,
    draftId: string,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'minutes.started',
      recordType: 'meeting',
      recordId: meetingId,
      after: { draftId },
    });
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
      const draft = await this.deps.minutes.draft(tx, meeting.id, { lock: true });
      // Read after the lock: a save that waited for an issue now sees it.
      await this.assertNotIssued(tx, target);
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
  ): Promise<void> {
    const { principal } = target;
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

    await this.issuer.publish(tx, principal, meeting, series, draft.items);
  }

  /** Only the company that runs the series, while it may write, on minutes it issued. */
  async assertMayGiveCopy(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
    minutesId: string,
  ): Promise<MinutesRow> {
    await assertProject(this.deps.settings, tx, projectId);
    await assertMayWrite(tx, projectId, principal.orgId);
    const row = await this.deps.minutes.issued(tx, projectId, { minutesId });
    if (row === undefined) throw new ProjectNotFoundError();
    if (!(await this.runsSeriesOf(tx, projectId, row, principal.orgId))) {
      throw new NotMinutesIssuerError();
    }
    return row;
  }

  async giveCopy(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
    minutesId: string,
    organisationId: string,
  ): Promise<void> {
    const row = await this.assertMayGiveCopy(tx, principal, projectId, minutesId);
    const waiting = (await this.deps.minutes.noCopies(tx, row.id)).find(
      (entry) => entry.organisationId === organisationId,
    );
    if (waiting === undefined) throw new MeetingConflictError('That company waits for no copy.');
    const company = companiesOf(await this.deps.minutes.places(tx, projectId)).get(organisationId);
    if (!company || !mayTakeCopy(company)) {
      throw new MeetingStateError('The company is not active on the project.');
    }
    if (!(await this.deps.minutes.markGiven(tx, waiting.id, principal.userId))) {
      throw new MeetingConflictError('That company waits for no copy.');
    }
    await this.issuer.giveCopy(tx, principal, row.id, company);
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'minutes.copy_given',
      recordType: 'meeting_minutes',
      recordId: row.id,
      after: { organisationId },
    });
  }

  private async runsSeriesOf(
    tx: TenantTransaction,
    projectId: string,
    row: MinutesRow,
    orgId: string,
  ): Promise<boolean> {
    const meeting = await this.deps.meetings.meeting(tx, projectId, row.meetingId);
    if (meeting === undefined) return false;
    return this.deps.meetings.originates(tx, meeting.seriesId, orgId);
  }

  private async present(
    tx: TenantTransaction,
    principal: Principal,
    projectId: string,
    row: MinutesRow,
  ): Promise<IssuedMinutesResponse> {
    const runsSeries = await this.runsSeriesOf(tx, projectId, row, principal.orgId);
    const mayGive = runsSeries && mayIssueMinutes(principal, projectId);
    return presentMinutes(this.deps.minutes, tx, row, {
      today: await this.today(tx, projectId),
      runsSeries,
      mayGive,
    });
  }

  private async today(tx: TenantTransaction, projectId: string): Promise<string> {
    const { timeZone } = await this.deps.settings.find(tx, projectId);
    return siteDate(this.deps.now(), timeZone);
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
    const page = draft && (await draftView(this.deps, tx, meeting, draft));
    const today = await this.today(tx, projectId);
    const carried = await this.deps.actions.carried(tx, principal.orgId, meeting);
    const people = await this.deps.minutes.personNames(
      tx,
      carried.flatMap((action) => (action.checkerUserId === null ? [] : [action.checkerUserId])),
    );
    const names = await this.deps.minutes.companyNames(
      tx,
      carried.flatMap((action) => [
        action.assigneeOrgId,
        action.checkOrgId,
        ...(action.forOrgId ? [action.forOrgId] : []),
      ]),
    );
    const actions: MinutesCommand[] = [];
    if (writes && taking.active && row === undefined && isWritableIn(meeting.status)) {
      actions.push(draft === undefined ? 'startDraft' : 'editDraft', 'assignNow');
      if (draft && meeting.status === 'held' && mayIssueMinutes(principal, projectId)) {
        actions.push('issue');
      }
    }
    return {
      meetingId,
      draft: page ?? null,
      issued: row === undefined ? null : await this.present(tx, principal, projectId, row),
      carriedActions: carried.map((action) => toAction(action, names, people, today)),
      actions,
    };
  }
}
