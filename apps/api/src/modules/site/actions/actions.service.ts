import { randomUUID } from 'node:crypto';
import {
  meetingActionFlaggedV1,
  meetingActionSentBackV1,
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
import { ActionStateError, NotActionPartyError, ProjectNotFoundError } from '../site.errors.js';
import { siteDate } from '../weather/weather-days.js';
import { assertProject } from '../meetings/meeting-reader.js';
import { companyOf, toAction } from './action.view.js';
import { checksFor, reportsFor } from './actions.access.js';
import type { ActionsRepository } from './actions.repository.js';
import { selfCheckOf } from './self-check.js';
import { actionCommands, STATUS_AFTER } from './domain/action-state.js';

const ACTIONS_CURSOR: CursorList<{ dueOn: string; id: string }> = {
  name: 'meeting-actions',
  sort: 'dueOn,id',
  position: z.strictObject({ dueOn: z.iso.date(), id: z.uuid() }),
};

const EVENT_OF = {
  reportDone: 'reported_done',
  accept: 'accepted',
  sendBack: 'sent_back',
  flag: 'flagged',
} as const satisfies Record<MeetingActionCommand, MeetingActionEventKind>;

/** The steps the company that acts is told of. */
const NOTICE_OF: Partial<Record<MeetingActionCommand, typeof meetingActionFlaggedV1>> = {
  flag: meetingActionFlaggedV1,
  sendBack: meetingActionSentBackV1,
};

export interface ActionTarget {
  readonly principal: Principal;
  readonly projectId: string;
  readonly actionId: string;
}

export interface ActionStep {
  readonly command: MeetingActionCommand;
  readonly expectedVersion: number;
  readonly note: string | null;
}

export interface ActionsDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly actions: ActionsRepository;
  readonly minutes: Pick<MinutesRepository, 'companyNames' | 'issued'>;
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
    { limit, cursor, seriesId, open }: ListMeetingActionsQuery,
  ): Promise<MeetingActionListResponse> {
    const scope = {
      tenantId: principal.tenantId,
      filters: { projectId, orgId: principal.orgId, seriesId, open: open?.toString() },
    };
    const after =
      cursor === undefined ? undefined : this.deps.cursors.decode(ACTIONS_CURSOR, scope, cursor);
    return this.read(principal, projectId, async (tx) => {
      const rows = await this.deps.actions.list(tx, projectId, principal.orgId, {
        seriesId,
        open,
        after,
        limit: limit + 1,
      });
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const names = await this.namesFor(tx, page);
      const today = await this.today(tx, projectId);
      return {
        items: page.map((row) => toAction(row, names, today)),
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
    const { principal, projectId, actionId } = target;
    await this.assertMayTake(tx, target, command);
    // Locked only now: a row lock is an update to the database, which hides others' rows.
    const action = await this.deps.actions.find(tx, projectId, actionId, { lock: true });
    if (action === undefined) throw new ProjectNotFoundError();
    assertRowVersionMatches(expectedVersion, action.rowVersion);
    const today = await this.today(tx, projectId);
    const own = await selfCheckOf(tx, this.deps.actions, principal, action);
    if (command === 'accept' && own.leftToAColleague) {
      throw new ActionStateError(
        'Somebody reports it done and a colleague accepts it: not one person.',
      );
    }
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
    const told = NOTICE_OF[command];
    if (told !== undefined) {
      await this.deps.outbox.emit(tx, told, {
        aggregateId: action.id,
        aggregateVersion: action.rowVersion + 1,
        projectId,
        actor: { type: 'user', id: principal.userId },
        payload: { action_id: action.id, acting_org_id: principal.orgId },
      });
    }
    return this.detail(tx, target);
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
    const names = await this.namesFor(
      tx,
      [action],
      events.map((event) => event.byOrgId),
    );
    const today = await this.today(tx, projectId);
    const minutes = await this.deps.minutes.issued(tx, projectId, { meetingId: action.meetingId });
    return {
      ...toAction(action, names, today),
      minutesId: minutes?.id ?? null,
      history: events.map((event) => ({
        kind: event.kind as MeetingActionEventKind,
        note: event.note,
        organisationName: companyOf(names, event.byOrgId),
        at: event.at.toISOString(),
        selfChecked: event.selfChecked,
      })),
      actions: taking.active
        ? this.commandsOf(principal, projectId, action, {
            today,
            ...(await selfCheckOf(tx, this.deps.actions, principal, action)),
          })
        : [],
    };
  }

  private namesFor(
    tx: TenantTransaction,
    rows: readonly ActionRow[],
    also: readonly string[] = [],
  ) {
    return this.deps.minutes.companyNames(tx, [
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
