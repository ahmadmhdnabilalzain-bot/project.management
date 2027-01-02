/** What a close-out item gives the approval engine (ADR-0014): accept or return is a step decision. */
import type { WorkflowDecisionOutcome } from '@pm/contracts';
import { eq, and } from 'drizzle-orm';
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
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import * as repository from '../closeout-item.repository.js';
import { handoverForbidden, handoverNotFound, noReviewer } from '../handover.errors.js';
import { ProjectCompanies } from '../handover.parties.js';
import {
  CLOSEOUT_ITEM_RECORD_TYPE,
  closeoutItem,
  closeoutItemRound,
} from '../persistence/schema.js';
import { noteDecision } from './closeout-decision.audit.js';
import type { CloseoutDeciders } from './closeout-deciders.js';

const RESULT_OF: Partial<Record<WorkflowDecisionOutcome, 'accepted' | 'returned'>> = {
  approved: 'accepted',
  revise_and_resubmit: 'returned',
};

export class CloseoutReviewWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(
    private readonly deciders: CloseoutDeciders,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly clock: Clock,
  ) {}

  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    if ((await repository.findItem(tx, record.id, { lock: true })) === undefined) {
      throw handoverNotFound();
    }
  }

  classify(): Promise<{ readonly recordClass: 'wsh'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'wsh', contractId: null });
  }

  /** The provider and the reviewing company reach the item's workflow; nobody else. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    actor: ActorContext,
  ): Promise<void> {
    const item = await this.current(tx, record.id);
    if (![item.ownerOrgId, item.reviewerOrgId].includes(actor.organisationId)) {
      throw handoverNotFound();
    }
  }

  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const item = await this.current(tx, record.id);
    return {
      confidential: false,
      ownerOrgId: item.ownerOrgId,
      ...(item.disciplineCode === null ? {} : { discipline: item.disciplineCode }),
    };
  }

  async resolve(
    tx: TenantTransaction,
    _step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const id = context.factsPublic['itemId'];
    const organisationId = context.factsPublic['reviewerOrg'];
    if (typeof id !== 'string' || typeof organisationId !== 'string') return [];
    const item = await this.current(tx, id);
    const companies = await ProjectCompanies.of(tx, context.projectId);
    // Nobody of the contractor's side reviews, whatever role they hold.
    if (!companies.mayReview(organisationId)) return [];
    const users = await this.deciders.of(tx, {
      tenantId: item.tenantId,
      projectId: context.projectId,
      organisationId,
      permission: 'closeout:review',
      record: item,
    });
    return users.map((userId) => ({ userId, organisationId }));
  }

  /** A step nobody can take would never open: the submit is refused instead. */
  onUnassignable(): Promise<void> {
    return Promise.reject(noReviewer());
  }

  /** The item and its round are written in the decision's own transaction. */
  async onStepDecided(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    // A deemed or system outcome never accepts an item.
    if (context.cause.kind !== 'person') throw handoverForbidden();
    const result = RESULT_OF[context.step.outcome as WorkflowDecisionOutcome];
    const item = await this.current(tx, context.record.id);
    if (result === undefined || item.status !== 'in_review') throw handoverForbidden();
    // The appointment may have changed since the step opened.
    const companies = await ProjectCompanies.of(tx, item.projectId);
    if (!companies.mayReview(context.cause.organisationId)) throw handoverForbidden();
    const at = this.clock.now();
    await tx
      .update(closeoutItemRound)
      .set({ outcome: result, decidedAt: at })
      .where(
        and(
          eq(closeoutItemRound.itemId, item.id),
          eq(closeoutItemRound.roundNo, item.currentRoundNo),
        ),
      );
    await tx
      .update(closeoutItem)
      .set({
        status: result,
        ...(result === 'accepted' ? { acceptedRoundNo: item.currentRoundNo } : {}),
        updatedBy: context.cause.userId,
        updatedAt: at,
      })
      .where(eq(closeoutItem.id, item.id));
    await noteDecision(this.audit, tx, context.cause, {
      action: `closeout_item.${result}`,
      record: { type: CLOSEOUT_ITEM_RECORD_TYPE, id: item.id },
      detail: { projectId: item.projectId, roundNo: item.currentRoundNo },
    });
  }

  /** Everything a close means was written with the decision. */
  onClosed(_tx: TenantTransaction, _event: ClosedEvent): Promise<undefined> {
    return Promise.resolve(undefined);
  }

  private async current(tx: TenantTransaction, id: string): Promise<repository.StoredItem> {
    const item = await repository.findItem(tx, id);
    if (item === undefined) throw handoverNotFound();
    return item;
  }
}
