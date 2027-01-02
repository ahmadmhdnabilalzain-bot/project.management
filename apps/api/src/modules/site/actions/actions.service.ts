import { randomUUID } from 'node:crypto';
import {
  meetingActionFlaggedV1,
  meetingActionSentBackV1,
  type ActionCheckRequest,
  type ActionCheckResult,
  type ListMeetingActionsQuery,
  type MeetingActionCommand,
  type MeetingActionDetailResponse,
  type MeetingActionListResponse,
  type MeetingActionStatus,
  type MeetingActionEventKind,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { z } from 'zod';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { CursorList, CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import type { MinutesRepository, ActionRow } from '../minutes/minutes.repository.js';
import { assertMayWrite, assertTakesPart } from '../site-access.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import {
  ActionStateError,
  NotActionPartyError,
  ProjectNotFoundError,
  unknownMeeting,
} from '../site.errors.js';
import { siteDate } from '../weather/weather-days.js';
import { assertProject } from '../meetings/meeting-reader.js';
import { companyOf, toAction } from './action.view.js';
import { checksFor, reportsFor } from './actions.access.js';
import type { ActionsRepository } from './actions.repository.js';
import type { MeetingRepository } from '../meetings/meeting.repository.js';
import { type SelfCheck, selfCheckOf } from './self-check.js';
import {
  actionCommands,
  checkOutcome,
  type CheckOutcome,
  STATUS_AFTER,
} from './domain/action-state.js';

const ACTIONS_CURSOR: CursorList<{ dueOn: string; id: string }> = {
  name: 'meeting-actions',
  sort: 'dueOn,id',
  position: z.strictObject({ dueOn: z.iso.date(), id: z.uuid() }),
};

/** The steps that only move the status or the flag; a recorded check has its own. */
type StepCommand = Exclude<MeetingActionCommand, 'check'>;

const EVENT_OF = {
  reportDone: 'reported_done',
  accept: 'accepted',
  sendBack: 'sent_back',
  flag: 'flagged',
} as const satisfies Record<StepCommand, MeetingActionEventKind>;

/** The steps the company that acts is told of. */
const NOTICE_OF: Partial<Record<MeetingActionEventKind, typeof meetingActionFlaggedV1>> = {
  flagged: meetingActionFlaggedV1,
  sent_back: meetingActionSentBackV1,
};

const NOT_ONE_PERSON = 'Somebody reports it done and a colleague accepts it: not one person.';

/** Why this check cannot be recorded on the action as it stands, if it cannot. */
function refusalOf(
  outcome: CheckOutcome,
  check: ActionCheckRequest,
  { action, today, own }: { action: ActionRow; today: string; own: SelfCheck },
): string | undefined {
  if (action.status === 'accepted') return 'The action is accepted.';
  if (action.status === 'cancelled') return 'The action is cancelled.';
  if (check.result === 'done' && own.leftToAColleague) return NOT_ONE_PERSON;
  if (outcome.needsNote && check.note === null) return 'Say what was found.';
  const next = check.nextCheckOn;
  if (next !== null && (next < today || next < action.dueOn)) {
    return 'The next check is not before today, nor before the date it is due.';
  }
  return undefined;
}

export interface ActionTarget {
  readonly principal: Principal;
  readonly projectId: string;
  readonly actionId: string;
}

export interface ActionCheckStep {
  readonly check: ActionCheckRequest;
  readonly expectedVersion: number;
}

export interface ActionStep {
  readonly command: StepCommand;
  readonly expectedVersion: number;
  readonly note: string | null;
}

export interface ActionsDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly actions: ActionsRepository;
  readonly names: Pick<MinutesRepository, 'companyNames' | 'personNames'>;
  readonly meetings: Pick<MeetingRepository, 'meeting'>;
  readonly minutes: Pick<MinutesRepository, 'issued'>;
  readonly settings: Pick<SiteSettingsRepository, 'find' | 'projectExists'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly cursors: Pick<CursorSigner, 'encode' | 'decode'>;
  readonly now: () => Date;
}

/** The actions of meetings: what a company was asked to do, and the check of it. */
export class ActionsService {
  constructor(private readonly deps: ActionsDependencies) {}

  async list(
    principal: Principal,
    projectId: string,
    { limit, cursor, ...filters }: ListMeetingActionsQuery,
  ): Promise<MeetingActionListResponse> {
    const scope = {
      tenantId: principal.tenantId,
      filters: {
        projectId,
        orgId: principal.orgId,
        ...filters,
        open: filters.open?.toString(),
        flagged: filters.flagged?.toString(),
      },
    };
    const after =
      cursor === undefined ? undefined : this.deps.cursors.decode(ACTIONS_CURSOR, scope, cursor);
    return this.read(principal, projectId, async (tx) => {
      const rows = await this.deps.actions.list(tx, projectId, principal.orgId, {
        ...filters,
        after,
        limit: limit + 1,
      });
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const names = await this.namesFor(tx, page);
      const people = await this.checkerNames(tx, page);
      const today = await this.today(tx, projectId);
      return {
        items: page.map((row) => toAction(row, names, people, today)),
        nextCursor:
          rows.length > limit && last
            ? this.deps.cursors.encode(ACTIONS_CURSOR, scope, { dueOn: last.dueOn, id: last.id })
            : null,
      };
    });
  }

  async get(
    principal: Principal,
    projectId: string,
    actionId: string,
  ): Promise<MeetingActionDetailResponse> {
    return this.read(principal, projectId, (tx) =>
      this.detail(tx, { principal, projectId, actionId }),
    );
  }

  /** The company that takes this step, while it may write. Anyone else learns only what it saw. */
  async assertMayTake(
    tx: TenantTransaction,
    { principal, projectId, actionId }: ActionTarget,
    command: MeetingActionCommand,
  ): Promise<ActionRow> {
    await assertProject(this.deps.settings, tx, projectId);
    await assertMayWrite(tx, projectId, principal.orgId);
    const action = await this.deps.actions.find(tx, projectId, actionId);
    if (action === undefined) throw new ProjectNotFoundError();
    const party = command === 'reportDone' ? reportsFor : checksFor;
    if (!party(principal, projectId, action)) throw new NotActionPartyError();
    return action;
  }

  async take(
    tx: TenantTransaction,
    target: ActionTarget,
    { command, expectedVersion, note }: ActionStep,
  ): Promise<MeetingActionDetailResponse> {
    const { principal, projectId } = target;
    const { action, today, own } = await this.locked(tx, target, command, expectedVersion);
    if (command === 'accept' && own.leftToAColleague) throw new ActionStateError(NOT_ONE_PERSON);
    if (!this.commandsOf(principal, projectId, action, { today, ...own }).includes(command)) {
      throw new ActionStateError(`The action is ${action.status.replace('_', ' ')}.`);
    }
    const values =
      command === 'flag'
        ? { flaggedAt: this.deps.now() }
        : {
            status: STATUS_AFTER[command],
            // A new round: what is reported done may be flagged again if it comes back.
            ...(command === 'reportDone' ? { flaggedAt: null } : {}),
          };
    await this.deps.actions.update(tx, action.id, values);
    await this.deps.actions.addEvent(tx, {
      id: randomUUID(),
      tenantId: action.tenantId,
      projectId,
      ownerOrgId: action.ownerOrgId,
      actionId: action.id,
      kind: EVENT_OF[command],
      note,
      byOrgId: principal.orgId,
      byUserId: principal.userId,
      selfChecked: command === 'accept' && own.selfChecked,
    });
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: `meeting_action.${EVENT_OF[command]}`,
      recordType: 'meeting_action',
      recordId: action.id,
      before: { status: action.status, flaggedAt: action.flaggedAt },
      after: { ...values, note },
    });
    await this.tell(tx, principal, action, EVENT_OF[command]);
    return this.detail(tx, target);
  }

  /** What the checker found: recorded, with what follows from it for the action. */
  async recordCheck(
    tx: TenantTransaction,
    target: ActionTarget,
    { check, expectedVersion }: ActionCheckStep,
  ): Promise<MeetingActionDetailResponse> {
    const { principal, projectId } = target;
    const { action, today, own } = await this.locked(tx, target, 'check', expectedVersion);
    const wasFlagged = action.flaggedAt !== null;
    const outcome = checkOutcome(
      { status: action.status as MeetingActionStatus, flagged: wasFlagged },
      check.result,
    );
    const refusal = refusalOf(outcome, check, { action, today, own });
    if (refusal !== undefined) throw new ActionStateError(refusal);
    await this.assertMeeting(tx, projectId, check.meetingId);
    const values = {
      status: outcome.status,
      flaggedAt: outcome.flagged ? (action.flaggedAt ?? this.deps.now()) : null,
      checkOn: check.nextCheckOn ?? action.checkOn,
      // Issuing the minutes tells a day that a check moved from a day somebody changed in them.
      lineCheckOn:
        check.nextCheckOn === null ? action.lineCheckOn : (action.lineCheckOn ?? action.checkOn),
    };
    await this.deps.actions.update(tx, action.id, values);
    const written = {
      tenantId: action.tenantId,
      projectId,
      ownerOrgId: action.ownerOrgId,
      actionId: action.id,
      note: check.note,
      byOrgId: principal.orgId,
      byUserId: principal.userId,
    };
    await this.deps.actions.addCheck(tx, {
      ...written,
      id: randomUUID(),
      meetingId: check.meetingId,
      checkDate: today,
      result: check.result,
      nextCheckOn: check.nextCheckOn,
    });
    if (outcome.event !== null) {
      await this.deps.actions.addEvent(tx, {
        ...written,
        id: randomUUID(),
        kind: outcome.event,
        selfChecked: outcome.event === 'accepted' && own.selfChecked,
      });
    }
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'meeting_action.checked',
      recordType: 'meeting_action',
      recordId: action.id,
      before: { status: action.status, flaggedAt: action.flaggedAt, checkOn: action.checkOn },
      after: { ...values, result: check.result, note: check.note },
    });
    if (outcome.event !== null) await this.tell(tx, principal, action, outcome.event);
    return this.detail(tx, target);
  }

  /** The action under a row lock, once the caller may take this step on the version they read. */
  private async locked(
    tx: TenantTransaction,
    target: ActionTarget,
    command: MeetingActionCommand,
    expectedVersion: number,
  ): Promise<{ action: ActionRow; today: string; own: SelfCheck }> {
    const { principal, projectId, actionId } = target;
    await this.assertMayTake(tx, target, command);
    // Locked only now: a row lock is an update to the database, which hides others' rows.
    const action = await this.deps.actions.find(tx, projectId, actionId, { lock: true });
    if (action === undefined) throw new ProjectNotFoundError();
    assertRowVersionMatches(expectedVersion, action.rowVersion);
    const today = await this.today(tx, projectId);
    const own = await selfCheckOf(tx, this.deps.actions, principal, action);
    return { action, today, own };
  }

  /** A meeting the caller's company cannot read is as unknown as one that does not exist. */
  private async assertMeeting(tx: TenantTransaction, projectId: string, meetingId: string | null) {
    if (meetingId === null) return;
    const found = await this.deps.meetings.meeting(tx, projectId, meetingId);
    if (found === undefined) throw unknownMeeting();
  }

  /** The company that acts hears of a flag and of a return; nothing else is sent. */
  private async tell(
    tx: TenantTransaction,
    principal: Principal,
    action: ActionRow,
    event: MeetingActionEventKind,
  ) {
    const notice = NOTICE_OF[event];
    if (notice === undefined) return;
    await this.deps.outbox.emit(tx, notice, {
      aggregateId: action.id,
      aggregateVersion: action.rowVersion + 1,
      projectId: action.projectId,
      actor: { type: 'user', id: principal.userId },
      payload: { action_id: action.id, acting_org_id: principal.orgId },
    });
  }

  private commandsOf(
    principal: Principal,
    projectId: string,
    action: ActionRow,
    on: { readonly today: string; readonly leftToAColleague: boolean },
  ): MeetingActionCommand[] {
    return actionCommands({
      status: action.status as MeetingActionStatus,
      dueOn: action.dueOn,
      checkOn: action.checkOn,
      today: on.today,
      leftToAColleague: on.leftToAColleague,
      flagged: action.flaggedAt !== null,
      mayReport: reportsFor(principal, projectId, action),
      mayCheck: checksFor(principal, projectId, action),
    });
  }

  private async detail(
    tx: TenantTransaction,
    { principal, projectId, actionId }: ActionTarget,
  ): Promise<MeetingActionDetailResponse> {
    const action = await this.deps.actions.find(tx, projectId, actionId);
    if (action === undefined) throw new ProjectNotFoundError();
    const taking = await assertTakesPart(tx, projectId, principal.orgId);
    const events = await this.deps.actions.events(tx, action.id);
    const checks = await this.deps.actions.checks(tx, action.id);
    const names = await this.namesFor(
      tx,
      [action],
      [...events, ...checks].map((entry) => entry.byOrgId),
    );
    const people = await this.checkerNames(tx, [action]);
    const today = await this.today(tx, projectId);
    const minutes = await this.deps.minutes.issued(tx, projectId, { meetingId: action.meetingId });
    const isParty = [action.ownerOrgId, action.assigneeOrgId, action.checkOrgId].includes(
      principal.orgId,
    );
    return {
      ...toAction(action, names, people, today),
      minutesId: minutes?.id ?? null,
      checks: checks.map((entry) => ({
        result: entry.result as ActionCheckResult,
        note: entry.note,
        checkDate: entry.checkDate,
        nextCheckOn: entry.nextCheckOn,
        meetingId: entry.meetingId,
        organisationName: companyOf(names, entry.byOrgId),
        at: entry.at.toISOString(),
      })),
      history: events.map((event) => ({
        kind: event.kind as MeetingActionEventKind,
        note: event.note,
        organisationName: companyOf(names, event.byOrgId),
        at: event.at.toISOString(),
        selfChecked: event.selfChecked,
        // What the minutes replaced was never given to their readers.
        changes: isParty ? (event.changes ?? null) : null,
      })),
      actions: taking.active
        ? this.commandsOf(principal, projectId, action, {
            today,
            ...(await selfCheckOf(tx, this.deps.actions, principal, action)),
          })
        : [],
    };
  }

  private checkerNames(tx: TenantTransaction, rows: readonly ActionRow[]) {
    return this.deps.names.personNames(
      tx,
      rows.flatMap((row) => (row.checkerUserId === null ? [] : [row.checkerUserId])),
    );
  }

  private namesFor(
    tx: TenantTransaction,
    rows: readonly ActionRow[],
    also: readonly string[] = [],
  ) {
    return this.deps.names.companyNames(tx, [
      ...also,
      ...rows.flatMap((row) => [
        row.assigneeOrgId,
        row.checkOrgId,
        ...(row.forOrgId ? [row.forOrgId] : []),
      ]),
    ]);
  }

  private async today(tx: TenantTransaction, projectId: string): Promise<string> {
    const { timeZone } = await this.deps.settings.find(tx, projectId);
    return siteDate(this.deps.now(), timeZone);
  }

  private async read<T>(
    { tenantId, orgId }: Principal,
    projectId: string,
    query: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const scope = { tenantId, projectId, partyOrgId: orgId };
    return this.deps.database.withScope(scope, async (tx) => {
      await assertProject(this.deps.settings, tx, projectId);
      await assertTakesPart(tx, projectId, orgId);
      return query(tx);
    });
  }
}
