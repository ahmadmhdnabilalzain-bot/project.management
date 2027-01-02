/** What a plan gives the approval engine (ADR-0014): one step, approve or return. */
import type { Clock } from '../../../platform/events/clock.js';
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
import type { InspectionReviewers } from '../inspections/inspection.reviewers.js';
import { mayActOnItp } from './itp.access.js';
import { itpForbidden, itpNotFound, noApprover } from './itp.errors.js';
import type { ItpRepository, ItpRow } from './itp.repository.js';

export const ITP_RECORD_TYPE = 'itp';

export class ItpWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(
    private readonly repository: ItpRepository,
    private readonly reviewers: Pick<InspectionReviewers, 'seated'>,
    private readonly clock: Clock,
  ) {}

  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    if ((await this.repository.find(tx, record.id, { lock: 'update' })) === null)
      throw itpNotFound();
  }

  classify(): Promise<{ readonly recordClass: 'wsh'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'wsh', contractId: null });
  }

  /** The writing and the approving company reach the workflow; nobody else. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    actor: ActorContext,
  ): Promise<void> {
    const plan = await this.current(tx, record.id);
    if (![plan.ownerOrgId, plan.reviewerOrgId].includes(actor.organisationId)) throw itpNotFound();
  }

  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const plan = await this.current(tx, record.id);
    return { confidential: false, ownerOrgId: plan.ownerOrgId, discipline: plan.disciplineCode };
  }

  async resolve(
    tx: TenantTransaction,
    _step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const id = context.factsPublic['itpId'];
    const organisationId = context.factsPublic['reviewerOrg'];
    if (typeof id !== 'string' || typeof organisationId !== 'string') return [];
    const plan = await this.current(tx, id);
    const { projectId } = context;
    const users = await this.reviewers.seated(
      tx,
      { tenantId: plan.tenantId, projectId, organisationId },
      (principal) => mayActOnItp(principal, projectId, 'itp:approve', plan),
    );
    return users.map((userId) => ({ userId, organisationId }));
  }

  /** A step nobody can take would never open: the sending is refused instead. */
  onUnassignable(): Promise<void> {
    return Promise.reject(noApprover());
  }

  async onStepDecided(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    const { outcome } = context.step;
    // No deadline and no system ever approves a plan for a person.
    if (context.cause.kind !== 'person') throw itpForbidden();
    if (outcome !== 'approved' && outcome !== 'revise_and_resubmit') throw itpForbidden();
    const plan = await this.current(tx, context.record.id);
    if (plan.status !== 'submitted') throw itpForbidden();
    const { userId } = context.cause;
    const at = this.clock.now();
    const approved = outcome === 'approved';
    // The engine refuses a return without a comment.
    const reason = context.decisions.at(-1)?.comment ?? null;
    await this.repository.update(tx, plan.id, {
      status: approved ? 'approved' : 'draft',
      approvedAt: approved ? at : null,
      returnReason: approved ? null : reason,
      updatedBy: userId,
      updatedAt: at,
    });
  }

  /** Everything a close of the step means was written with the decision. */
  onClosed(_tx: TenantTransaction, _event: ClosedEvent): Promise<undefined> {
    return Promise.resolve(undefined);
  }

  private async current(tx: TenantTransaction, id: string): Promise<ItpRow> {
    const plan = await this.repository.find(tx, id);
    if (plan === null) throw itpNotFound();
    return plan;
  }
}
