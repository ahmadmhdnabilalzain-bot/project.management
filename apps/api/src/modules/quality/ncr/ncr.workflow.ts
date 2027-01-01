/** What a report gives the approval engine (ADR-0014): the answer to a proposed action. */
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
import { mayOnNcr } from './ncr.access.js';
import { ncrForbidden, ncrNotFound, noReviewer } from './ncr.errors.js';
import type { NcrRepository, StoredNcr } from './ncr.repository.js';

export class NcrWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(
    private readonly repository: NcrRepository,
    private readonly reviewers: Pick<InspectionReviewers, 'seated'>,
    private readonly clock: Clock,
  ) {}

  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    if ((await this.repository.find(tx, record.id, { lock: true })) === null) throw ncrNotFound();
  }

  classify(): Promise<{ readonly recordClass: 'wsh'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'wsh', contractId: null });
  }

  /** The companies that act on the report reach its workflow; nobody else. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    actor: ActorContext,
  ): Promise<void> {
    const ncr = await this.current(tx, record.id);
    const parties = [ncr.issuerOrgId, ncr.reviewerOrgId, ncr.respondingOrgId];
    if (!parties.includes(actor.organisationId)) throw ncrNotFound();
  }

  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const ncr = await this.current(tx, record.id);
    return {
      confidential: false,
      ownerOrgId: ncr.issuerOrgId,
      discipline: ncr.disciplineCode,
      ...(ncr.locationPath === null ? {} : { locationPath: ncr.locationPath }),
    };
  }

  async resolve(
    tx: TenantTransaction,
    _step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const id = context.factsPublic['ncrId'];
    const organisationId = context.factsPublic['reviewerOrg'];
    if (typeof id !== 'string' || typeof organisationId !== 'string') return [];
    const ncr = await this.current(tx, id);
    const { projectId } = context;
    const users = await this.reviewers.seated(
      tx,
      { tenantId: ncr.tenantId, projectId, organisationId },
      (principal) => mayOnNcr(principal, projectId, 'ncr:accept_capa', ncr),
    );
    return users.map((userId) => ({ userId, organisationId }));
  }

  /** A step nobody can take would never open: the answer is refused instead. */
  onUnassignable(): Promise<void> {
    return Promise.reject(noReviewer());
  }

  async onStepDecided(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    const { outcome } = context.step;
    // No deadline and no system ever accepts an action for a person.
    if (context.cause.kind !== 'person') throw ncrForbidden();
    if (outcome !== 'approved' && outcome !== 'revise_and_resubmit') throw ncrForbidden();
    const ncr = await this.current(tx, context.record.id);
    const latest = (await this.repository.responses(tx, ncr.id)).at(-1);
    if (ncr.status !== 'rca_proposed' || latest === undefined) throw ncrForbidden();
    const { userId } = context.cause;
    if (userId === latest.submittedBy) throw ncrForbidden();
    const at = this.clock.now();
    const accepted = outcome === 'approved';
    await this.repository.decideResponse(tx, latest.id, {
      decision: accepted ? 'accepted' : 'rejected',
      decidedBy: userId,
      decidedAt: at,
      decisionComment: context.decisions.at(-1)?.comment ?? null,
    });
    await this.repository.update(tx, ncr.id, {
      status: accepted ? 'accepted' : 'acknowledged',
      ...(accepted ? { disposition: latest.proposedDisposition } : {}),
      updatedBy: userId,
      updatedAt: at,
    });
  }

  /** Everything a close of the step means was written with the decision. */
  onClosed(_tx: TenantTransaction, _event: ClosedEvent): Promise<undefined> {
    return Promise.resolve(undefined);
  }

  private async current(tx: TenantTransaction, id: string): Promise<StoredNcr> {
    const ncr = await this.repository.find(tx, id);
    if (ncr === null) throw ncrNotFound();
    return ncr;
  }
}
