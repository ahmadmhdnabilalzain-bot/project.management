/**
 * What a variation gives the approval engine (ADR-0014). The register's status after a submission
 * is written here and nowhere else: a step that opens, a return and the close (R-VAR-3).
 */
import type { VariationStatus } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import { contractParties } from '../../contracts/index.js';
import type { AssigneeContext, Candidate, StepDefinition } from '../../platform/workflow/index.js';
import type {
  ActorContext,
  AssigneeResolver,
  ClosedEvent,
  RecordPolicyAttributes,
  RecordRef,
  ReturnedEvent,
  StepHookContext,
  WorkflowModulePort,
} from '../../platform/workflow/ports.js';
import {
  isInReview,
  statusWhenReturned,
  statusWhileOpen,
  VARIATION_STEPS,
} from '../domain/approval.js';
import {
  noVariationReviewer,
  rejectionIsTheOwners,
  variationForbidden,
  variationNotFound,
} from '../variation.errors.js';
import type { VariationRecords } from '../variation.records.js';
import * as repository from '../variation.repository.js';
import type { StoredVariation } from '../variation.repository.js';
import { ASSESSOR_ROLES, OWNER_ROLES, type VariationReviewers } from './variation.reviewers.js';

const REVIEW_OF: Readonly<Record<string, { roles: typeof ASSESSOR_ROLES; need: Permission }>> = {
  [VARIATION_STEPS.assessment]: { roles: ASSESSOR_ROLES, need: 'variation:review' },
  [VARIATION_STEPS.owner]: { roles: OWNER_ROLES, need: 'variation:approve' },
};

export class VariationWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(
    private readonly reviewers: VariationReviewers,
    private readonly records: VariationRecords,
    private readonly clock: Clock,
  ) {}

  /**
   * A reviewer's company may lock the row only while it is in review. Outside that there is no
   * open step to race for, and the engine gives the right refusal.
   */
  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    if ((await repository.findVariation(tx, record.id, { lock: true })) !== undefined) return;
    const row = await this.current(tx, record.id);
    if (isInReview(row.status)) throw variationNotFound();
  }

  classify(): Promise<{ readonly recordClass: 'wsh'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'wsh', contractId: null });
  }

  /**
   * The register row is read by every party; the review and its comments by the company that raised
   * it and the companies on the contract.
   */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    actor: ActorContext,
  ): Promise<void> {
    const row = await this.current(tx, record.id);
    if (row.raisedByOrgId === actor.organisationId) return;
    const parties = await contractParties(tx, row.contractId);
    if (!parties.some((party) => party.participantId === actor.participantId)) {
      throw variationNotFound();
    }
  }

  /**
   * A consultant's roles reach their own company's records only (A2), so the record is assigned to
   * the assessing company. Also after its step is gone, so that a late decision is told so.
   */
  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const row = await this.current(tx, record.id);
    const assessor = await this.reviewers.assessor(tx, row.contractId);
    return {
      confidential: false,
      ownerOrgId: row.raisedByOrgId,
      ...(assessor ? { assignedOrgId: assessor.organisationId } : {}),
    };
  }

  async resolve(
    tx: TenantTransaction,
    step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const id = context.factsPublic['variationId'];
    const review = REVIEW_OF[step.key];
    if (typeof id !== 'string' || review === undefined) return [];
    const row = await this.current(tx, id);
    const roles = await this.reviewers.stepRoles(tx, row.contractId, review.roles);
    return this.reviewers.holding(
      tx,
      {
        tenantId: row.tenantId,
        projectId: context.projectId,
        contractId: row.contractId,
        roles,
      },
      review.need,
      step,
    );
  }

  /** A step nobody can take would never open: the submit or the decision is refused instead. */
  onUnassignable(): Promise<void> {
    return Promise.reject(noVariationReviewer());
  }

  async onStepOpened(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    // Nothing is deemed or decided by a timer: only a person moves a variation.
    if (context.cause.kind !== 'person') throw variationForbidden();
    const status = statusWhileOpen(context.step.key);
    if (status !== undefined) await this.move(tx, context.record, status);
  }

  async onReturned(tx: TenantTransaction, event: ReturnedEvent): Promise<void> {
    const row = await this.current(tx, event.record.id);
    // `under_assessment` is the consultant's step: the owner's opens as `awaiting_owner`.
    if (event.outcome === 'rejected' && row.status === 'under_assessment' && row.hasCost) {
      throw rejectionIsTheOwners();
    }
    await this.move(tx, event.record, statusWhenReturned(event.outcome));
  }

  /** A withdrawal and a recall are written by the request that asked for them. */
  async onClosed(tx: TenantTransaction, event: ClosedEvent): Promise<undefined> {
    if (event.outcome === 'withdrawn') return undefined;
    // Only a person's approval approves: nothing is ever deemed.
    if (event.outcome !== 'approved' || event.closedBy !== 'user') throw variationForbidden();
    await this.close(tx, event.record);
    return undefined;
  }

  private async close(tx: TenantTransaction, record: RecordRef): Promise<void> {
    const row = await this.current(tx, record.id);
    const stored = await repository.updateVariation(tx, row.id, {
      status: 'approved',
      decidedAt: this.clock.now(),
    });
    await this.records.followed(tx, stored);
  }

  private async move(
    tx: TenantTransaction,
    record: RecordRef,
    status: VariationStatus,
  ): Promise<void> {
    const row = await this.current(tx, record.id);
    if (row.status === status) return;
    const stored = await repository.updateVariation(tx, row.id, { status });
    await this.records.followed(tx, stored);
  }

  private async current(tx: TenantTransaction, id: string): Promise<StoredVariation> {
    const row = await repository.findVariation(tx, id);
    if (row === undefined) throw variationNotFound();
    return row;
  }
}
