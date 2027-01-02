/** What a permit gives the approval engine (ADR-0014): issue and authorise are step decisions. */
import type { PtwStatus } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { AssigneeContext, Candidate, StepDefinition } from '../../platform/workflow/index.js';
import type {
  ActorContext,
  AssigneeResolver,
  ClosedEvent,
  RecordPolicyAttributes,
  RecordRef,
  StepHookContext,
  WorkflowModulePort,
} from '../../platform/workflow/ports.js';
import type { PermitEvaluation } from './permit.evaluation.js';
import {
  noIssuer,
  notPendingChecks,
  pastValidity,
  permitForbidden,
  permitNotFound,
} from './permit.errors.js';
import type { PermitRepository, StoredPermit } from './permit.repository.js';
import type { PermitReviewers } from './permit.reviewers.js';
import type { PermitTransitions } from './permit.transitions.js';
import { statusOf } from './permit.status.js';

interface Step {
  /** The status the permit waits in for this decision, and the one it moves to. */
  readonly from: PtwStatus;
  readonly to: PtwStatus;
  readonly column: 'issuerUserId' | 'authoriserUserId';
  readonly action: string;
}

const STEPS: Readonly<Record<string, Step>> = {
  issue: { from: 'pending_checks', to: 'issued', column: 'issuerUserId', action: 'ptw.issued' },
  authorise: {
    from: 'issued',
    to: 'authorised',
    column: 'authoriserUserId',
    action: 'ptw.authorised',
  },
};

export interface WorkflowDependencies {
  readonly repository: PermitRepository;
  readonly reviewers: PermitReviewers;
  readonly evaluation: PermitEvaluation;
  readonly transitions: PermitTransitions;
  readonly clock: Clock;
}

export class PermitWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(private readonly deps: WorkflowDependencies) {}

  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    if ((await this.deps.repository.find(tx, record.id, { lock: true })) === null) {
      throw permitNotFound();
    }
  }

  classify(): Promise<{ readonly recordClass: 'wsh'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'wsh', contractId: null });
  }

  /** Only the permit's own company decides on it. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    actor: ActorContext,
  ): Promise<void> {
    if ((await this.current(tx, record.id)).ownerOrgId !== actor.organisationId) {
      throw permitNotFound();
    }
  }

  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const permit = await this.current(tx, record.id);
    return {
      confidential: false,
      ownerOrgId: permit.ownerOrgId,
      locationPath: permit.locationPath,
    };
  }

  async resolve(
    tx: TenantTransaction,
    step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const id = context.factsPublic['permitId'];
    if (typeof id !== 'string') return [];
    const permit = await this.current(tx, id);
    const users = await this.deps.reviewers.deciders(tx, {
      tenantId: permit.tenantId,
      projectId: context.projectId,
      permission: step.permission as Permission,
      permit,
    });
    // Who asked for it does not decide on it; the sender is barred by the chain.
    return users
      .filter((userId) => userId !== permit.createdBy)
      .map((userId) => ({ userId, organisationId: permit.ownerOrgId }));
  }

  /** A step nobody can take would never open: the submit or the decision is refused instead. */
  onUnassignable(): Promise<void> {
    return Promise.reject(noIssuer());
  }

  /** The decision, checked and recorded in its own transaction. */
  async onStepDecided(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    // A deemed or system outcome never issues a permit.
    if (context.cause.kind !== 'person') throw permitForbidden();
    const step = STEPS[context.step.key];
    if (step === undefined) throw permitForbidden();
    const permit = await this.current(tx, context.record.id);
    // The decision counts from its turn at the place lock, which its checks need.
    await this.deps.repository.lockPlaces(tx, permit.projectId);
    const now = this.deps.clock.now();
    if (statusOf(permit, now) === 'expired') throw pastValidity();
    if (permit.status !== step.from) throw notPendingChecks();
    const { userId } = context.cause;
    if (userId === permit.createdBy || userId === permit.holderUserId) throw permitForbidden();
    const cause = { kind: 'user' as const, userId };
    if (context.step.outcome !== 'approved') {
      if (context.step.outcome !== 'revise_and_resubmit') throw permitForbidden();
      await this.deps.transitions.move(tx, permit, {
        to: 'rejected',
        cause,
        at: now,
        action: 'ptw.rejected',
        changes: {
          rejectedReason: context.decisions.at(-1)?.comment ?? null,
          issuerUserId: null,
          authoriserUserId: null,
        },
      });
      return;
    }
    await this.deps.evaluation.require(tx, permit, context.step.key as 'issue', now);
    await this.deps.transitions.move(tx, permit, {
      to: step.to,
      cause,
      at: now,
      action: step.action,
      changes: { [step.column]: userId },
    });
  }

  /** Everything a close means was written with the decision, or by the sweep that asked for it. */
  onClosed(_tx: TenantTransaction, _event: ClosedEvent): Promise<undefined> {
    return Promise.resolve(undefined);
  }

  private async current(tx: TenantTransaction, id: string): Promise<StoredPermit> {
    const permit = await this.deps.repository.find(tx, id);
    if (permit === null) throw permitNotFound();
    return permit;
  }
}
