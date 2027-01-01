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
  type RenewPermit,
  type SubmitPermit,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { ActorContext } from '../../platform/workflow/ports.js';
import type { WorkflowEngineService } from '../../platform/workflow/workflow-engine.service.js';
import { leadTimeMet, validityAllowed, withinTotal } from './domain/lifecycle.js';
import { may } from './permit.access.js';
import { ensurePermitChain, PTW_TEMPLATE_KEY } from './permit.chain.js';
import type { PermitEvaluation } from './permit.evaluation.js';
import {
  leadTimeNotMet,
  notActive,
  notEditable,
  notIssued,
  notPendingChecks,
  notRenewalDue,
  notSuspended,
  pastValidity,
  permitForbidden,
  referenceInvalid,
  renewalNotRequested,
  totalValidityExceeded,
  validityExceeded,
} from './permit.errors.js';
import { mayLift, mayTakeOverStop } from './domain/parties.js';
import { type Caller, type PermitReads, statusOf } from './permit.read.js';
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

/**
 * The statuses a permit can be stopped in, and closed from (design §3.1). A stopped permit is not
 * closed: the stop is lifted first, by whoever may lift it.
 */
const WORKING: ReadonlySet<PtwStatus> = new Set(['active', 'renewal_due']);

const NO_RENEWAL_REQUEST = {
  renewalRequestedTo: null,
  renewalRequestedBy: null,
  renewalRequestedAt: null,
} as const;

export class PermitLifecycle {
  constructor(private readonly deps: LifecycleDependencies) {}

  async submit(tx: TenantTransaction, change: ActingChange, input: SubmitPermit): Promise<void> {
    const { permit, now } = await this.own(tx, change, 'ptw:submit');
    if (permit.status !== 'requested' && permit.status !== 'rejected') throw notEditable();
    const type = PTW_TYPES[permit.typeKey as PtwTypeKey];
    if (!leadTimeMet(type.leadDays, permit.validFrom, now)) throw leadTimeNotMet();
    const sent: StoredPermit = { ...permit, inductionAttested: input.teamInducted };
    await this.deps.evaluation.require(tx, sent, 'request', now);
    const { userId } = change.caller.principal;
    // Before the engine: it asks who may issue, which reads the holder and the state.
    await this.deps.transitions.move(tx, permit, {
      to: 'pending_checks',
      cause: { kind: 'user', userId },
      at: now,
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
    const { permit, now } = await this.own(tx, change, 'ptw:issue');
    if (permit.status === 'requested' || permit.status === 'rejected') throw notPendingChecks();
    const { userId } = change.caller.principal;
    if (userId === permit.holderUserId || userId === permit.createdBy) throw permitForbidden();
    this.deps.moneyGuard.checkAll({ reason: input.reason });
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
    const { permit, now } = await this.own(tx, change, 'ptw:edit');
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

  /** The holder’s side asks for the next period, in the last hours of the running one. */
  async requestRenewal(tx: TenantTransaction, change: Change, input: RenewPermit): Promise<void> {
    const { permit, now, status } = await this.own(tx, change, 'ptw:edit');
    const { userId } = change.caller.principal;
    const validTo = new Date(input.validTo);
    await this.periodAllowed(tx, permit, { validTo, now, status });
    await this.deps.repository.update(tx, permit.id, {
      renewalRequestedTo: validTo,
      renewalRequestedBy: userId,
      renewalRequestedAt: now,
      updatedBy: userId,
      updatedAt: now,
    });
    await this.record(tx, change.caller, permit.id, 'ptw.renewal_requested', {
      validTo: input.validTo,
    });
  }

  /** A second person, who neither asked for it nor holds the permit, approves the period. */
  async renew(tx: TenantTransaction, change: Change, input: RenewPermit): Promise<void> {
    const { permit, now, status } = await this.own(tx, change, 'ptw:renew');
    const validTo = new Date(input.validTo);
    await this.periodAllowed(tx, permit, { validTo, now, status });
    const { userId } = change.caller.principal;
    if (userId === permit.holderUserId) throw permitForbidden();
    const requestedBy = permit.renewalRequestedBy;
    // The approval names the period: what was asked for may have changed since it was read.
    if (requestedBy === null || permit.renewalRequestedTo?.getTime() !== validTo.getTime()) {
      throw renewalNotRequested();
    }
    if (userId === requestedBy) throw permitForbidden();
    await this.deps.evaluation.require(tx, { ...permit, validTo }, 'renew', now);
    await this.deps.repository.addRenewal(tx, {
      tenantId: permit.tenantId,
      projectId: permit.projectId,
      permitId: permit.id,
      renewalDate: dubaiDateOf(now),
      periodStart: permit.validTo,
      validTo,
      requestedBy,
      renewedBy: userId,
      renewedAt: now,
    });
    await this.deps.transitions.move(tx, permit, {
      to: 'active',
      cause: { kind: 'user', userId },
      at: now,
      action: 'ptw.renewed',
      changes: { validTo, ...NO_RENEWAL_REQUEST },
    });
  }

  /** Due, once a Dubai day, at most a day long, and within the longest time of the kind. */
  private async periodAllowed(
    tx: TenantTransaction,
    permit: StoredPermit,
    { validTo, now, status }: { validTo: Date; now: Date; status: PtwStatus },
  ): Promise<void> {
    if (status !== 'renewal_due') throw notRenewalDue();
    if (!validityAllowed(permit.validTo, validTo)) throw validityExceeded();
    const { maxTotalDays } = PTW_TYPES[permit.typeKey as PtwTypeKey];
    if (!withinTotal(permit.validFrom, validTo, maxTotalDays)) throw totalValidityExceeded();
    const today = dubaiDateOf(now);
    const renewals = await this.deps.repository.renewals(tx, permit.id);
    if (renewals.some((renewal) => renewal.renewalDate === today)) throw notRenewalDue();
  }

  /**
   * Stops the work at once. Any company with the right may, not only the permit's. On work that a
   * contractor stopped, the client side or a consultant puts its own stop (`mayTakeOverStop`).
   */
  async suspend(tx: TenantTransaction, change: Change, reason: string): Promise<void> {
    const { permit, now, status } = await this.permitted(tx, change, 'ptw:suspend');
    if (!WORKING.has(status) && !(await this.takesOver(tx, change.caller, permit, status))) {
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
   * stopped it, and only if the checks still pass.
   */
  async lift(tx: TenantTransaction, change: Change): Promise<void> {
    const { permit, now, status } = await this.permitted(tx, change, 'ptw:suspend');
    if (status !== 'suspended') throw notSuspended();
    const { userId } = change.caller.principal;
    if (userId === permit.suspendedBy) throw permitForbidden();
    const stopper = permit.suspendedOrgId ?? permit.ownerOrgId;
    const appointments = await this.deps.repository.appointments(tx, permit.projectId, stopper);
    if (!mayLift(change.caller.principal, stopper, appointments)) throw permitForbidden();
    await this.deps.evaluation.require(tx, permit, 'lift', now);
    await this.deps.transitions.move(tx, permit, {
      to: 'active',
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
  }

  /** The work is done and the place is handed back safe. */
  async close(tx: TenantTransaction, change: Change, input: ClosePermit): Promise<void> {
    const { permit, now, status } = await this.own(tx, change, 'ptw:close');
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

  private async permitted(
    tx: TenantTransaction,
    { caller, id, expectedRowVersion }: Change,
    permission: Permission,
  ): Promise<{ permit: StoredPermit; now: Date; status: PtwStatus }> {
    const permit = await this.deps.reads.visible(tx, caller, id, { lock: true });
    if (!may(caller.principal, caller.projectId, permission, permit)) throw permitForbidden();
    assertRowVersionMatches(expectedRowVersion, permit.rowVersion);
    // Read after the lock: a wait does not carry a command past the end.
    const now = this.deps.clock.now();
    const status = statusOf(permit, now);
    if (status === 'expired' || status === 'closed') throw pastValidity();
    return { permit, now, status };
  }

  /** The same, for a command only the permit's own company gives. */
  private async own(tx: TenantTransaction, change: Change, permission: Permission) {
    const held = await this.permitted(tx, change, permission);
    if (held.permit.ownerOrgId !== change.caller.principal.orgId) throw permitForbidden();
    return held;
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
