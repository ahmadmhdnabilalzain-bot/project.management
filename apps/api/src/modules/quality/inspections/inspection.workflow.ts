/** What a work inspection gives the approval engine (ADR-0014): the result is a step decision. */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type {
  ActorContext,
  AssigneeResolver,
  ClosedEvent,
  RecordPolicyAttributes,
  RecordRef,
  StepHookContext,
  WorkflowModulePort,
} from '../../platform/workflow/ports.js';
import type { AssigneeContext, Candidate, StepDefinition } from '../../platform/workflow/index.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { InspectionStatus, WorkflowDecisionOutcome } from '@pm/contracts';
import { isMatchItem } from './checklist.port.js';
import { outcomeAllowed, unanswered } from './domain/rules.js';
import {
  actionsNeeded,
  checklistIncomplete,
  inspectionForbidden,
  inspectionNotFound,
  materialApprovalEnded,
  materialMismatch,
  noInspector,
  notBookable,
} from './inspection.errors.js';
import type { MaterialInspectionRegistry } from '../../../platform/materials/material-inspections.js';
import type { InspectionRepository } from './inspection.repository.js';
import type { InspectionReviewers } from './inspection.reviewers.js';

const STATUS_OF: Partial<Record<WorkflowDecisionOutcome, InspectionStatus>> = {
  approved: 'approved',
  approved_with_comments: 'approved_with_comments',
  revise_and_resubmit: 'returned',
  rejected: 'rejected',
};

export class InspectionWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(
    private readonly repository: InspectionRepository,
    private readonly reviewers: InspectionReviewers,
    private readonly clock: Clock,
    /** Told of the result of a material inspection, in the decision's transaction. */
    private readonly outcomes?: Pick<MaterialInspectionRegistry, 'decided'>,
  ) {}

  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    if ((await this.repository.find(tx, record.id, { lock: true })) === null) {
      throw inspectionNotFound();
    }
  }

  classify(): Promise<{ readonly recordClass: 'wsh'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'wsh', contractId: null });
  }

  /** The requester and the inspecting company reach the record's workflow; nobody else. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    actor: ActorContext,
  ): Promise<void> {
    const request = await this.current(tx, record.id);
    if (![request.ownerOrgId, request.counterpartOrgId].includes(actor.organisationId)) {
      throw inspectionNotFound();
    }
  }

  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const request = await this.current(tx, record.id);
    return {
      confidential: false,
      ownerOrgId: request.ownerOrgId,
      discipline: request.disciplineCode,
      ...(request.locationPath === null ? {} : { locationPath: request.locationPath }),
    };
  }

  async resolve(
    tx: TenantTransaction,
    _step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const id = context.factsPublic['inspectionId'];
    const organisationId = context.factsPublic['consultantOrg'];
    if (typeof id !== 'string' || typeof organisationId !== 'string') return [];
    const request = await this.current(tx, id);
    const users = await this.reviewers.inspectors(tx, {
      tenantId: request.tenantId,
      projectId: context.projectId,
      organisationId,
      record: request,
    });
    // The policy already leaves out whoever created the request (maker-checker, R-54).
    return users.map((userId) => ({ userId, organisationId }));
  }

  /** A step nobody can take would never open: the submit is refused instead. */
  onUnassignable(): Promise<void> {
    return Promise.reject(noInspector());
  }

  /** The result, recorded in the decision's own transaction. */
  async onStepDecided(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    const { outcome } = context.step;
    // A deemed or system outcome never records an inspection result.
    if (context.cause.kind !== 'person') throw inspectionForbidden();
    const status = STATUS_OF[outcome as WorkflowDecisionOutcome];
    if (status === undefined) throw inspectionForbidden();
    const request = await this.current(tx, context.record.id);
    if (!outcomeAllowed(request.status as InspectionStatus, outcome as WorkflowDecisionOutcome)) {
      throw notBookable();
    }
    const { userId } = context.cause;
    // R-8: the engine bars the sender; the creator is barred here and by the database.
    if (userId === request.createdBy) throw inspectionForbidden();
    const attempt = await this.repository.attempt(tx, request);
    const at = this.clock.now();
    if (status === 'approved' || status === 'approved_with_comments') {
      const missing = unanswered(
        (await this.repository.items(tx, attempt.id)).map((item) => ({
          itemKey: item.itemKey,
          mandatory: item.mandatory,
          answer: item.inspectorAnswer as 'unanswered',
        })),
      );
      if (missing.length > 0) throw checklistIncomplete(missing);
      // R-11: material that is not what was approved cannot be approved, only sent back.
      if (request.kind === 'material' && (await this.isOtherMaterial(tx, attempt.id))) {
        throw materialMismatch();
      }
      // A later rejection ends an approval, also one named before it (ruling).
      if (request.kind === 'material' && (await this.namesEndedApproval(tx, request))) {
        throw materialApprovalEnded();
      }
    }
    const drafted = await this.repository.actions(tx, attempt.id);
    if (status === 'approved_with_comments') {
      if (drafted.length === 0) throw actionsNeeded();
      await this.repository.issueActions(tx, attempt.id, at);
    } else if (drafted.length > 0) {
      await this.repository.replaceDraftActions(tx, attempt.id, []);
    }
    const comment = context.decisions.at(-1)?.comment ?? null;
    await this.repository.updateAttempt(
      tx,
      attempt.id,
      status === 'returned'
        ? { returnedReason: comment, returnedAt: at }
        : { result: status, resultComment: comment, inspectedBy: userId, inspectedAt: at },
    );
    await this.repository.update(tx, request.id, { status, updatedBy: userId, updatedAt: at });
    if (request.kind === 'material' && status !== 'returned') {
      await this.outcomes?.decided(tx, {
        tenantId: request.tenantId,
        projectId: request.projectId,
        inspectionId: request.id,
        approved: status !== 'rejected',
        actor: { userId, organisationId: context.cause.organisationId },
      });
    }
  }

  /** Everything a close means was written with the decision, or by the cancel that asked for it. */
  onClosed(_tx: TenantTransaction, _event: ClosedEvent): Promise<undefined> {
    return Promise.resolve(undefined);
  }

  private async isOtherMaterial(tx: TenantTransaction, attemptId: string): Promise<boolean> {
    const items = await this.repository.items(tx, attemptId);
    return items.some((item) => isMatchItem(item.itemKey) && item.inspectorAnswer === 'no');
  }

  private async namesEndedApproval(
    tx: TenantTransaction,
    request: { readonly id: string; readonly projectId: string },
  ): Promise<boolean> {
    const named = (await this.repository.material(tx, request.id))?.materialSubmittalId;
    if (named == null) return false;
    return this.repository.approvalHasEnded(tx, request.projectId, named);
  }

  private async current(tx: TenantTransaction, id: string) {
    const request = await this.repository.find(tx, id);
    if (request === null) throw inspectionNotFound();
    return request;
  }
}
