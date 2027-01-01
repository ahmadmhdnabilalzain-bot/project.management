/** What a waiver request gives the approval engine (ADR-0014). The requirement is the record. */
import type { WorkflowDecisionOutcome } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { principalFor, type ParticipationRepository } from '../../auth-session/index.js';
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
import { developerApprovers } from './developer-approvers.js';
import { forbidden, noApprover, notOpen, requirementNotFound } from './authority.errors.js';
import type {
  AuthorityRegisterRepository,
  RequirementRow,
} from './authority-register.repository.js';

export class AuthorityWaiverWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(
    private readonly repository: AuthorityRegisterRepository,
    private readonly participations: Pick<ParticipationRepository, 'loadParticipation'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly clock: Clock,
  ) {}

  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    await this.current(tx, record.id, { lock: true });
  }

  classify(): Promise<{ readonly recordClass: 'wsh'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'wsh', contractId: null });
  }

  /** The register is the project's; the engine already keeps the instance inside the project. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    _actor: ActorContext,
  ): Promise<void> {
    await this.current(tx, record.id);
  }

  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const row = await this.current(tx, record.id);
    return { confidential: false, ownerOrgId: row.waiverRequestedByOrgId ?? '' };
  }

  /** Everybody on the developer's side who holds the approval, never the one who asked. */
  async resolve(
    tx: TenantTransaction,
    _step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const id = context.factsPublic['requirementId'];
    if (typeof id !== 'string') return [];
    const row = await this.current(tx, id);
    const approvers = await developerApprovers(
      tx,
      async (seatTx, { tenantId, userId, projectId }) => {
        const seat = await this.participations.loadParticipation(
          seatTx,
          tenantId,
          userId,
          projectId,
        );
        return seat === null ? null : principalFor(seat);
      },
      { tenantId: row.tenantId, projectId: context.projectId },
    );
    return approvers.filter(({ userId }) => userId !== row.waiverRequestedBy);
  }

  /** A step nobody can take would never open: the request is refused instead. */
  onUnassignable(): Promise<void> {
    return Promise.reject(noApprover());
  }

  /** The developer's answer, written in the decision's own transaction. */
  async onStepDecided(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    // A deemed or system outcome never waives anything.
    if (context.cause.kind !== 'person') throw forbidden();
    const { userId } = context.cause;
    const outcome = context.step.outcome as WorkflowDecisionOutcome;
    const row = await this.current(tx, context.record.id, { lock: true });
    if (userId === row.waiverRequestedBy) throw forbidden();
    if (row.decision !== 'open' || row.waiverRequestedBy === null) throw notOpen();
    const approved = outcome === 'approved';
    await this.repository.update(
      tx,
      row.id,
      approved
        ? { decision: 'waived', waivedAt: this.clock.now(), waivedBy: userId }
        : // The instance id stays: a later request follows it.
          { waiverReason: null, waiverRequestedBy: null, waiverRequestedByOrgId: null },
      userId,
    );
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: userId,
      action: approved ? 'authority_requirement.waived' : 'authority_requirement.waiver_rejected',
      recordType: 'authority_requirement',
      recordId: row.id,
      after: { decision: approved ? 'waived' : 'open' },
    });
  }

  onClosed(_tx: TenantTransaction, _event: ClosedEvent): Promise<undefined> {
    return Promise.resolve(undefined);
  }

  private async current(
    tx: TenantTransaction,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<RequirementRow> {
    const row = await this.repository.findInScope(tx, id, options);
    if (row === null) throw requirementNotFound();
    return row;
  }
}
