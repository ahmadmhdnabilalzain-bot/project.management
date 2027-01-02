/**
 * The actions of an incident (design `04-hse-incidents.md` §3.8): who has to do what by when, and
 * somebody else verifying it. A company that neither handles the incident nor owns the action
 * reads the shared text only.
 */
import type {
  ActionDone,
  AddAction,
  Effectiveness,
  IncidentAction,
  IncidentActionList,
  VerifyAction,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import { assertRowVersionMatches, StaleVersionError } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import { may } from '../hse.access.js';
import type { Caller } from '../hse.commands.js';
import { hseForbidden, hseNotFound, referenceInvalid } from '../hse.errors.js';
import { assertHandles, handles } from './incident.access.js';
import { reasonRequired, stageNotAllowed } from './incident.errors.js';
import type { ActionRow, IncidentFollowupRepository } from './incident.followup.repository.js';
import { guardTexts, handled } from './incident.guard.js';
import type { IncidentReads } from './incident.read.js';
import type { IncidentRepository, FoundIncident } from './incident.repository.js';

export interface ActionDependencies {
  readonly reads: IncidentReads;
  readonly incidents: Pick<IncidentRepository, 'lock' | 'canOwnAction'>;
  readonly followup: IncidentFollowupRepository;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export interface ActionCommand {
  readonly caller: Caller;
  readonly incidentId: string;
  readonly actionId: string;
  readonly expectedRowVersion: number;
}

const viewOf = (principal: Principal, incident: FoundIncident, row: ActionRow): IncidentAction => {
  const full = row.ownerOrgId === principal.orgId || handles(principal, incident, 'incident:view');
  return {
    id: row.id,
    ref: row.ref,
    type: row.type as IncidentAction['type'],
    status: row.status as IncidentAction['status'],
    ownerOrgId: row.ownerOrgId,
    dueOn: row.dueOn,
    description: full ? row.description : null,
    sharedDescription: row.sharedDescription,
    language: row.language as IncidentAction['language'],
    doneAt: row.doneAt?.toISOString() ?? null,
    doneNote: full ? row.doneNote : null,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    returnedReason: full ? row.returnedReason : null,
    effectivenessCheckOn: row.effectivenessCheckOn,
    effectivenessResult: row.effectivenessResult as IncidentAction['effectivenessResult'],
    rowVersion: row.rowVersion,
  };
};

export class IncidentActionService {
  constructor(private readonly deps: ActionDependencies) {}

  async list(
    tx: TenantTransaction,
    caller: Caller,
    incidentId: string,
  ): Promise<IncidentActionList> {
    const incident = await this.deps.reads.visible(tx, caller, incidentId);
    const rows = await this.deps.followup.actions(tx, incidentId);
    return { items: rows.map((row) => viewOf(caller.principal, incident, row)) };
  }

  /** The action as its writer gets it back. */
  async one(
    tx: TenantTransaction,
    caller: Caller,
    incidentId: string,
    actionId: string,
  ): Promise<IncidentAction> {
    const incident = await this.deps.reads.visible(tx, caller, incidentId);
    return viewOf(caller.principal, incident, await this.row(tx, incidentId, actionId));
  }

  /** The rights alone: a stored answer is replayed also after the incident moved on. */
  async assertMayAdd(tx: TenantTransaction, caller: Caller, incidentId: string): Promise<void> {
    const incident = await this.deps.reads.visible(tx, caller, incidentId);
    assertHandles(caller.principal, incident, 'incident:investigate');
  }

  /** The id of the new action. */
  async add(
    tx: TenantTransaction,
    caller: Caller,
    incidentId: string,
    input: AddAction,
  ): Promise<string> {
    const { principal, projectId } = caller;
    const incident = await handled(tx, this.deps, caller, incidentId, 'incident:investigate');
    const now = this.deps.clock.now();
    if (input.dueOn < dubaiDateOf(now)) throw referenceInvalid('dueOn');
    if (input.effectivenessCheckOn !== undefined && input.effectivenessCheckOn < input.dueOn) {
      throw referenceInvalid('effectivenessCheckOn');
    }
    if (!(await this.deps.incidents.canOwnAction(tx, projectId, input.ownerOrgId))) {
      throw referenceInvalid('ownerOrgId');
    }
    guardTexts(this.deps.moneyGuard, {
      description: input.description,
      sharedDescription: input.sharedDescription,
    });
    const seq = (await this.deps.followup.actions(tx, incidentId)).length + 1;
    const id = randomUUID();
    await this.deps.followup.addAction(tx, {
      ...input,
      id,
      tenantId: principal.tenantId,
      projectId,
      incidentId,
      seq,
      ref: `${incident.ref}-A${String(seq)}`,
      createdBy: principal.userId,
      createdAt: now,
      updatedAt: now,
    });
    await this.record(tx, principal, 'incident.action_added', id);
    return id;
  }

  async done(
    tx: TenantTransaction,
    command: ActionCommand,
    input: ActionDone,
  ): Promise<IncidentAction> {
    const { caller, incidentId, actionId } = command;
    const { principal, projectId } = caller;
    await this.deps.incidents.lock(tx, incidentId);
    const incident = await this.deps.reads.visible(tx, caller, incidentId);
    const row = await this.row(tx, incidentId, actionId);
    // Only the company that owns it says that it is done.
    const owns =
      row.ownerOrgId === principal.orgId &&
      may(principal, projectId, 'incident_action:complete', {
        ownerOrgId: row.ownerOrgId,
        locationPath: incident.locationPath,
      });
    if (!owns) throw hseForbidden();
    this.assertAt(incident, row, command, 'open');
    guardTexts(this.deps.moneyGuard, { note: input.note });
    return this.save(tx, command, incident, row, 'incident.action_done', {
      status: 'done',
      doneAt: this.deps.clock.now(),
      doneBy: principal.userId,
      doneNote: input.note ?? null,
    });
  }

  async verify(
    tx: TenantTransaction,
    command: ActionCommand,
    input: VerifyAction,
  ): Promise<IncidentAction> {
    const { principal } = command.caller;
    const { incident, row } = await this.overseen(tx, command, 'incident:investigate');
    this.assertAt(incident, row, command, 'done');
    if (row.doneBy === principal.userId) throw hseForbidden();
    if (input.decision === 'verified') {
      return this.save(tx, command, incident, row, 'incident.action_verified', {
        status: 'verified',
        verifiedAt: this.deps.clock.now(),
        verifiedBy: principal.userId,
        returnedReason: null,
      });
    }
    if (input.reason === undefined) throw reasonRequired();
    guardTexts(this.deps.moneyGuard, { reason: input.reason });
    return this.save(tx, command, incident, row, 'incident.action_returned', {
      status: 'open',
      doneAt: null,
      doneBy: null,
      returnedReason: input.reason,
    });
  }

  async effectiveness(
    tx: TenantTransaction,
    command: ActionCommand,
    input: Effectiveness,
  ): Promise<IncidentAction> {
    const { principal } = command.caller;
    const { incident, row } = await this.overseen(tx, command, 'incident:close');
    this.assertAt(incident, row, command, 'verified');
    const tooEarly =
      row.effectivenessCheckOn !== null &&
      row.effectivenessCheckOn > dubaiDateOf(this.deps.clock.now());
    if (row.type !== 'preventive' || row.effectivenessResult !== null || tooEarly) {
      throw stageNotAllowed(
        tooEarly ? 'The day of the check has not come.' : 'This action takes no check.',
      );
    }
    if (row.doneBy === principal.userId) throw hseForbidden();
    return this.save(tx, command, incident, row, 'incident.action_checked', {
      effectivenessResult: input.result,
      effectivenessBy: principal.userId,
    });
  }

  private async overseen(
    tx: TenantTransaction,
    { caller, incidentId, actionId }: ActionCommand,
    permission: 'incident:investigate' | 'incident:close',
  ) {
    const incident = await handled(tx, this.deps, caller, incidentId, permission);
    return { incident, row: await this.row(tx, incidentId, actionId) };
  }

  private assertAt(
    incident: FoundIncident,
    row: ActionRow,
    { expectedRowVersion }: ActionCommand,
    status: IncidentAction['status'],
  ): void {
    if (incident.status === 'closed' || incident.status === 'void' || row.status !== status) {
      throw stageNotAllowed('The action is at another stage.');
    }
    assertRowVersionMatches(expectedRowVersion, row.rowVersion);
  }

  private async row(
    tx: TenantTransaction,
    incidentId: string,
    actionId: string,
  ): Promise<ActionRow> {
    const row = await this.deps.followup.action(tx, incidentId, actionId);
    if (row === null) throw hseNotFound();
    return row;
  }

  private async save(
    tx: TenantTransaction,
    { caller, incidentId, actionId, expectedRowVersion }: ActionCommand,
    incident: FoundIncident,
    row: ActionRow,
    event: string,
    values: Partial<ActionRow>,
  ): Promise<IncidentAction> {
    const saved = await this.deps.followup.changeAction(tx, row.id, expectedRowVersion, {
      ...values,
      updatedAt: this.deps.clock.now(),
    });
    if (!saved) throw new StaleVersionError(expectedRowVersion, expectedRowVersion + 1);
    await this.record(tx, caller.principal, event, actionId);
    return viewOf(caller.principal, incident, await this.row(tx, incidentId, actionId));
  }

  private async record(
    tx: TenantTransaction,
    principal: Principal,
    action: string,
    actionId: string,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: 'incident_action',
      recordId: actionId,
    });
  }
}
