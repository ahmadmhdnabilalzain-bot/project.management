/**
 * What a deviation gives the approval engine (ADR-0014). The register's status after the start of
 * the assessment is written here and nowhere else. The database holds who may move it where.
 */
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
import type { VariationReviewers } from '../approval/variation.reviewers.js';
import { variationForbidden } from '../variation.errors.js';
import type { VariationRecords } from '../variation.records.js';
import { DEVIATION_REVIEW } from './approval-chain.js';
import { deviationNotFound, noDeviationReviewer } from './deviation.errors.js';
import * as repository from './deviation.repository.js';
import type { NewDeviation, StoredDeviation } from './deviation.repository.js';

export class DeviationWorkflow implements WorkflowModulePort, AssigneeResolver {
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
    if ((await repository.findDeviation(tx, record.id, { lock: true })) !== undefined) return;
    await this.current(tx, record.id);
  }

  classify(): Promise<{ readonly recordClass: 'wsh'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'wsh', contractId: null });
  }

  /** The register row is read by every party; the review by the raiser and the contract's parties. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    actor: ActorContext,
  ): Promise<void> {
    const row = await this.current(tx, record.id);
    if (row.raisedByOrgId === actor.organisationId) return;
    const parties = await contractParties(tx, row.contractId);
    if (!parties.some((party) => party.participantId === actor.participantId)) {
      throw deviationNotFound();
    }
  }

  /** A consultant's roles reach their own company's records only (A2). */
  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const row = await this.current(tx, record.id);
    const assessor = await this.reviewers.assessor(tx, row.contractId);
    return {
      confidential: false,
      ownerOrgId: row.raisedByOrgId,
      ...(assessor ? { assignedOrgId: assessor.organisationId } : {}),
    };
  }

  /** The person who raised a finding does not decide on it; nor does the company, from outside. */
  async resolve(
    tx: TenantTransaction,
    step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const id = context.factsPublic['deviationId'];
    const review = DEVIATION_REVIEW[step.key];
    if (typeof id !== 'string' || review === undefined) return [];
    const row = await this.current(tx, id);
    const roles = await this.reviewers.stepRoles(tx, row.contractId, review.roles);
    const holding = await this.reviewers.holding(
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
    return holding.filter((candidate) => candidate.userId !== row.createdBy);
  }

  onUnassignable(): Promise<void> {
    return Promise.reject(noDeviationReviewer());
  }

  async onStepOpened(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    // Nothing is deemed or decided by a timer: only a person moves a deviation.
    if (context.cause.kind !== 'person') throw variationForbidden();
    const status = DEVIATION_REVIEW[context.step.key]?.status;
    if (status !== undefined) await this.follow(tx, context.record, { status });
  }

  /**
   * The candidates leave out who raised the finding; a delegate never goes through that list, so
   * the decision is checked as well.
   */
  async onStepDecided(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    if (context.cause.kind !== 'person') throw variationForbidden();
    const row = await this.current(tx, context.record.id);
    if (context.cause.userId === row.createdBy) throw variationForbidden();
  }

  async onReturned(tx: TenantTransaction, event: ReturnedEvent): Promise<void> {
    // The chain offers no "revise and resubmit".
    if (event.outcome !== 'rejected') throw variationForbidden();
    await this.follow(tx, event.record, this.decided('rejected', 'rejected_rework'));
  }

  async onClosed(tx: TenantTransaction, event: ClosedEvent): Promise<undefined> {
    if (event.outcome === 'withdrawn') return undefined;
    if (event.outcome !== 'approved' || event.closedBy !== 'user') throw variationForbidden();
    await this.follow(tx, event.record, this.decided('accepted', 'accepted'));
    return undefined;
  }

  private decided(status: string, decision: string): Partial<NewDeviation> {
    return { status, decision, decidedAt: this.clock.now() };
  }

  private async follow(
    tx: TenantTransaction,
    record: RecordRef,
    change: Partial<NewDeviation>,
  ): Promise<void> {
    const row = await this.current(tx, record.id);
    if (row.status === change.status) return;
    const stored = await repository.updateDeviation(tx, row.id, change);
    await this.records.deviationFollowed(tx, stored);
  }

  private async current(tx: TenantTransaction, id: string): Promise<StoredDeviation> {
    const row = await repository.findDeviation(tx, id);
    if (row === undefined) throw deviationNotFound();
    return row;
  }
}
