/**
 * What a claim for time gives the approval engine (ADR-0014). The claim's status after a
 * submission is written here and nowhere else, and so is what an acceptance does: the days, and
 * in the same transaction the entry in the contract-date ledger (R-EOT-5).
 */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import { contractParties, type ContractCaller } from '../../contracts/index.js';
import type { AssigneeContext, Candidate, StepDefinition } from '../../platform/workflow/index.js';
import type {
  ActorContext,
  AssigneeResolver,
  ClosedEvent,
  HookCause,
  RecordPolicyAttributes,
  RecordRef,
  ReturnedEvent,
  StepHookContext,
  WorkflowModulePort,
} from '../../platform/workflow/ports.js';
import type { VariationReviewers } from '../approval/variation.reviewers.js';
import { variationForbidden } from '../variation.errors.js';
import { EOT_REVIEW, EOT_STEPS } from './approval-chain.js';
import { REVIEW_STATUSES } from './domain/lifecycle.js';
import { claimNotFound, determinationRequired, noClaimReviewer } from './eot.errors.js';
import type { EotRecords } from './eot.records.js';
import * as repository from './eot.repository.js';
import type { ClaimChange, StoredClaim } from './eot.repository.js';

/** Writes the ledger entry in the name of the person who accepted. */
export type AcceptClaimDays = (
  tx: TenantTransaction,
  claim: StoredClaim,
  acceptedBy: { readonly userId: string; readonly organisationId: string },
  daysAccepted: number,
) => Promise<void>;

export class EotWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(
    private readonly reviewers: VariationReviewers,
    private readonly records: Pick<EotRecords, 'followed'>,
    private readonly extend: AcceptClaimDays,
    private readonly clock: Clock,
  ) {}

  /**
   * A reviewer's company may lock the row only while it is in review. Outside that there is no
   * open step to race for, and the engine gives the right refusal.
   */
  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    if ((await repository.findClaim(tx, record.id, { lock: true })) !== undefined) return;
    const row = await this.current(tx, record.id);
    if (REVIEW_STATUSES.includes(row.status as (typeof REVIEW_STATUSES)[number])) {
      throw claimNotFound();
    }
  }

  classify(): Promise<{ readonly recordClass: 'wsh'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'wsh', contractId: null });
  }

  /** The claim is read by every party; its review by the raiser and the contract's parties. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    actor: ActorContext,
  ): Promise<void> {
    const row = await this.current(tx, record.id);
    if (row.raisedByOrgId === actor.organisationId) return;
    const parties = await contractParties(tx, row.contractId);
    if (!parties.some((party) => party.participantId === actor.participantId)) {
      throw claimNotFound();
    }
  }

  /** A consultant's roles reach their own company's records only (A2). */
  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const row = await this.current(tx, record.id);
    const [engineer] = await this.reviewers.companies(tx, {
      contractId: row.contractId,
      roles: ['engineer'],
    });
    return {
      confidential: false,
      ownerOrgId: row.raisedByOrgId,
      ...(engineer?.organisationId ? { assignedOrgId: engineer.organisationId } : {}),
    };
  }

  async resolve(
    tx: TenantTransaction,
    step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const id = context.factsPublic['eotClaimId'];
    const review = EOT_REVIEW[step.key];
    if (typeof id !== 'string' || review === undefined) return [];
    const row = await this.current(tx, id);
    return this.reviewers.holding(
      tx,
      {
        tenantId: row.tenantId,
        projectId: context.projectId,
        contractId: row.contractId,
        roles: review.roles,
      },
      review.need,
    );
  }

  onUnassignable(): Promise<void> {
    return Promise.reject(noClaimReviewer());
  }

  /** The owner's step opens only on a determined claim: an approval without a figure is undone. */
  async onStepOpened(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    // Nothing is deemed or decided by a timer: only a person moves a claim.
    if (context.cause.kind !== 'person') throw variationForbidden();
    const status = EOT_REVIEW[context.step.key]?.status;
    if (status === undefined) return;
    const row = await this.current(tx, context.record.id);
    if (context.step.key === EOT_STEPS.owner && row.daysDetermined === null) {
      throw determinationRequired();
    }
    await this.follow(tx, row, { status });
  }

  /**
   * The owner's approval is the acceptance. It is handled here, where the engine names the person:
   * the claim and the ledger change together or not at all.
   */
  async onStepDecided(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    if (context.step.key !== EOT_STEPS.owner) return;
    if (context.decisions.at(-1)?.outcome !== 'approved') return;
    const person = personOf(context.cause);
    const row = await this.current(tx, context.record.id);
    const daysAccepted = row.daysDetermined;
    if (daysAccepted === null) throw determinationRequired();
    const accepted = await this.follow(tx, row, {
      status: 'accepted',
      daysAccepted,
      decidedAt: this.clock.now(),
    });
    // Nothing granted moves no date.
    if (daysAccepted > 0) await this.extend(tx, accepted, person, daysAccepted);
  }

  async onReturned(tx: TenantTransaction, event: ReturnedEvent): Promise<void> {
    const row = await this.current(tx, event.record.id);
    const status = event.outcome === 'rejected' ? 'rejected' : 'returned';
    await this.follow(tx, row, {
      status,
      decidedAt: this.clock.now(),
      // The consultant's unfinished figure is not a determination.
      ...(row.status === 'under_assessment' ? { daysDetermined: null } : {}),
    });
  }

  /** The acceptance was written by the owner's decision; a close without one is refused. */
  async onClosed(tx: TenantTransaction, event: ClosedEvent): Promise<undefined> {
    if (event.outcome === 'withdrawn') return undefined;
    const row = await this.current(tx, event.record.id);
    if (event.outcome !== 'approved' || row.status !== 'accepted') throw variationForbidden();
    return undefined;
  }

  private async follow(
    tx: TenantTransaction,
    row: StoredClaim,
    change: ClaimChange,
  ): Promise<StoredClaim> {
    if (row.status === change.status) return row;
    const stored = await repository.updateClaim(tx, row.id, change);
    await this.records.followed(tx, stored);
    return stored;
  }

  private async current(tx: TenantTransaction, id: string): Promise<StoredClaim> {
    const row = await repository.findClaim(tx, id);
    if (row === undefined) throw claimNotFound();
    return row;
  }
}

function personOf(cause: HookCause): Pick<ContractCaller['principal'], 'userId'> & {
  readonly organisationId: string;
} {
  if (cause.kind !== 'person') throw variationForbidden();
  return { userId: cause.userId, organisationId: cause.organisationId };
}
