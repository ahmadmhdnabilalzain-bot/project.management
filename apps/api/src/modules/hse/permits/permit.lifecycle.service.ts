/**
 * The commands that move a permit (design 04-hse-core §3.1). Issue and authorise are steps of the
 * approval engine (`permit.workflow.ts`); the rest is here. Every command locks the permit, then
 * asks the clock: nothing is done to a permit that ended.
 */
import {
  PTW_TYPES,
  type AcknowledgeConflict,
  type ClosePermit,
  type PtwStatus,
  type PtwTypeKey,
  type SubmitPermit,
} from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { ActorContext } from '../../platform/workflow/ports.js';
import type { WorkflowEngineService } from '../../platform/workflow/workflow-engine.service.js';
import { leadTimeMet } from './domain/lifecycle.js';
import { endApproval } from './permit.approval.js';
import { ensurePermitChain, PTW_TEMPLATE_KEY } from './permit.chain.js';
import type { PermitEvaluation } from './permit.evaluation.js';
import {
  leadTimeNotMet,
  notActive,
  notEditable,
  notIssued,
  notPendingChecks,
  notSuspended,
  permitForbidden,
  referenceInvalid,
} from './permit.errors.js';
import { mayLift, mayTakeOverStop } from './domain/parties.js';
import { heldPermit, NO_RENEWAL_REQUEST, ownPermit, STOPPABLE, WORKING } from './permit.command.js';
import { type Caller, type PermitReads } from './permit.read.js';
import type { PermitRepository, StoredPermit } from './permit.repository.js';
import type { Change } from './permit.service.js';
import { PERMIT_RECORD_TYPE, type PermitTransitions } from './permit.transitions.js';

export interface LifecycleDependencies {
  readonly repository: PermitRepository;
  readonly reads: PermitReads;
  readonly evaluation: PermitEvaluation;
  readonly transitions: PermitTransitions;
  readonly engine: Pick<WorkflowEngineService, 'submit' | 'resubmit' | 'systemWithdraw' | 'get'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export interface ActingChange extends Change {
  readonly actor: ActorContext;
}

export class PermitLifecycle {
  constructor(private readonly deps: LifecycleDependencies) {}

  async submit(tx: TenantTransaction, change: ActingChange, input: SubmitPermit): Promise<void> {
    const { permit, now: sentAt } = await ownPermit(this.deps, tx, change, 'ptw:submit', {
      underPlaceLock: true,
    });
    if (permit.status !== 'requested' && permit.status !== 'rejected') throw notEditable();
    const type = PTW_TYPES[permit.typeKey as PtwTypeKey];
    if (!leadTimeMet(type.leadDays, permit.validFrom, sentAt)) throw leadTimeNotMet();
    const sent: StoredPermit = { ...permit, inductionAttested: input.teamInducted };
    await this.deps.evaluation.require(tx, sent, 'request', sentAt);
    const { userId } = change.caller.principal;
    // Before the engine: it asks who may issue, which reads the holder and the state.
    await this.deps.transitions.move(tx, permit, {
      to: 'pending_checks',
      cause: { kind: 'user', userId },
      at: sentAt,
      action: 'ptw.submitted',
      changes: {
        inductionAttested: input.teamInducted,
        holderUserId: userId,
        issuerUserId: null,
        authoriserUserId: null,
        rejectedReason: null,
      },
    });
    const instanceId = await this.startRound(tx, change.actor, permit, type.twoRole);
    await this.deps.repository.update(tx, permit.id, { workflowInstanceId: instanceId });
  }

  /** The issuer accepts one overlap, with a reason. */
  async acknowledge(
    tx: TenantTransaction,
    change: Change,
    input: AcknowledgeConflict,
  ): Promise<void> {
    const { permit } = await ownPermit(this.deps, tx, change, 'ptw:issue');
    if (permit.status === 'requested' || permit.status === 'rejected') throw notPendingChecks();
    const { userId } = change.caller.principal;
    if (userId === permit.holderUserId || userId === permit.createdBy) throw permitForbidden();
    this.deps.moneyGuard.checkAll({ reason: input.reason });
    // Behind any renewal or sending of the other permit: its new time is read, not its old one.
    await this.deps.repository.lockPlaces(tx, permit.projectId);
    const now = this.deps.clock.now();
    const conflicts = await this.deps.evaluation.conflicts(tx, permit, now);
    if (!conflicts.some((one) => one.permit.id === input.conflictingPermitId)) {
      throw referenceInvalid('conflictingPermitId');
    }
    await this.deps.repository.acknowledge(tx, {
      tenantId: permit.tenantId,
      projectId: permit.projectId,
      permitId: permit.id,
      conflictingPermitId: input.conflictingPermitId,
      reason: input.reason,
      acknowledgedBy: userId,
      acknowledgedAt: now,
    });
    await this.deps.repository.update(tx, permit.id, { updatedBy: userId, updatedAt: now });
    await this.record(tx, change.caller, permit.id, 'ptw.conflict_acknowledged', {
      conflictingPermitId: input.conflictingPermitId,
    });
  }

  /** The holder takes the issued permit, and work may start in its window. */
  async accept(tx: TenantTransaction, change: Change): Promise<void> {
    const { permit, now } = await ownPermit(this.deps, tx, change, 'ptw:edit', {
      underPlaceLock: true,
    });
    const type = PTW_TYPES[permit.typeKey as PtwTypeKey];
    if (permit.status !== (type.twoRole ? 'authorised' : 'issued')) throw notIssued();
    const { userId } = change.caller.principal;
    // Four eyes: who issued or authorised it does not also hold it.
    if (userId === permit.issuerUserId || userId === permit.authoriserUserId) {
      throw permitForbidden();
    }
    await this.deps.evaluation.require(tx, permit, 'accept', now);
    await this.deps.transitions.move(tx, permit, {
      to: 'active',
      cause: { kind: 'user', userId },
      at: now,
      action: 'ptw.activated',
      changes: { holderUserId: userId },
    });
  }

  /**
   * Stops the work at once. Any company with the right may, not only the permit's. On work that a
   * contractor stopped, the client side or a consultant puts its own stop (`mayTakeOverStop`).
   */
  async suspend(tx: TenantTransaction, change: Change, reason: string): Promise<void> {
    // Behind a permit just going to work in the place, which then sees this stop or is seen.
    const { permit, now, status } = await heldPermit(this.deps, tx, change, 'ptw:suspend', {
      underPlaceLock: true,
    });
    if (!STOPPABLE.has(status) && !(await this.takesOver(tx, change.caller, permit, status))) {
      throw notActive();
    }
    this.deps.moneyGuard.checkAll({ reason });
    const { userId } = change.caller.principal;
    await this.deps.transitions.move(tx, permit, {
      to: 'suspended',
      cause: { kind: 'user', userId },
      at: now,
      action: 'ptw.suspended',
      changes: {
        suspendedReason: reason,
        suspendedBy: userId,
        suspendedOrgId: change.caller.principal.orgId,
        suspendedAt: now,
        ...NO_RENEWAL_REQUEST,
      },
    });
  }

  private async takesOver(
    tx: TenantTransaction,
    { principal }: Caller,
    permit: StoredPermit,
    status: PtwStatus,
  ): Promise<boolean> {
    if (status !== 'suspended') return false;
    const stopper = permit.suspendedOrgId ?? permit.ownerOrgId;
    const appointments = await this.deps.repository.appointments(tx, permit.projectId, stopper);
    return mayTakeOverStop(principal, stopper, appointments);
  }

  /**
   * By the company that stopped the work, or a consultant (`mayLift`); never by the person who
   * stopped it. The permit goes back to what it was, if the checks still pass; one whose time has
   * ended while the stop stood is written as expired.
   */
  async lift(tx: TenantTransaction, change: Change): Promise<void> {
    const { permit, now, status } = await heldPermit(this.deps, tx, change, 'ptw:suspend', {
      underPlaceLock: true,
    });
    if (status !== 'suspended') throw notSuspended();
    const { userId } = change.caller.principal;
    if (userId === permit.suspendedBy) throw permitForbidden();
    const stopper = permit.suspendedOrgId ?? permit.ownerOrgId;
    const appointments = await this.deps.repository.appointments(tx, permit.projectId, stopper);
    if (!mayLift(change.caller.principal, stopper, appointments)) throw permitForbidden();
    const ended = now >= permit.validTo;
    if (!ended) await this.deps.evaluation.require(tx, permit, 'lift', now);
    await this.deps.transitions.move(tx, permit, {
      to: ended ? 'expired' : await this.deps.repository.statusBeforeStop(tx, permit.id),
      cause: { kind: 'user', userId },
      at: now,
      action: 'ptw.suspension_lifted',
      changes: {
        suspendedReason: null,
        suspendedBy: null,
        suspendedOrgId: null,
        suspendedAt: null,
      },
    });
    if (ended) await endApproval(this.deps.engine, tx, permit);
  }

  /** The work is done and the place is handed back safe. */
  async close(tx: TenantTransaction, change: Change, input: ClosePermit): Promise<void> {
    const { permit, now, status } = await ownPermit(this.deps, tx, change, 'ptw:close');
    if (!WORKING.has(status)) throw notActive();
    this.deps.moneyGuard.checkAll({ handbackNote: input.handbackNote });
    const { userId } = change.caller.principal;
    await this.deps.transitions.move(tx, permit, {
      to: 'closed',
      cause: { kind: 'user', userId },
      at: now,
      action: 'ptw.closed',
      changes: {
        handbackNote: input.handbackNote,
        closedBy: userId,
        closedAt: now,
        ...NO_RENEWAL_REQUEST,
      },
    });
  }

  /** The first send starts an instance; after a rejection the same one opens its next cycle. */
  private async startRound(
    tx: TenantTransaction,
    actor: ActorContext,
    permit: StoredPermit,
    twoRole: boolean,
  ): Promise<string> {
    const { engine } = this.deps;
    const round = {
      actor,
      factsPublic: { permitId: permit.id, ownerOrg: permit.ownerOrgId, twoRole },
    };
    if (permit.workflowInstanceId !== null) {
      const { state } = await engine.get(tx, permit.workflowInstanceId);
      if (state.status === 'awaiting_resubmission') {
        await engine.resubmit(tx, { ...round, instanceId: state.id });
        return state.id;
      }
    }
    await ensurePermitChain(tx, permit.tenantId);
    const snapshot = await engine.submit(tx, {
      ...round,
      record: { type: PERMIT_RECORD_TYPE, id: permit.id },
      templateKey: PTW_TEMPLATE_KEY,
      ...(permit.workflowInstanceId === null
        ? {}
        : { previousInstanceId: permit.workflowInstanceId }),
    });
    return snapshot.state.id;
  }

  private async record(
    tx: TenantTransaction,
    { principal }: Caller,
    id: string,
    action: string,
    after: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: PERMIT_RECORD_TYPE,
      recordId: id,
      after,
    });
  }
}
