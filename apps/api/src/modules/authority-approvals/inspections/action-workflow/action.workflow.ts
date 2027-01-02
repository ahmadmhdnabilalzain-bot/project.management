/** What an action gives the approval engine (ADR-0014). The action is the record. */
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { participants, projectMembers, users } from '../../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { AuditWriter } from '../../../../platform/audit/audit-writer.js';
import type { Clock } from '../../../../platform/events/clock.js';
import { principalFor, type ParticipationRepository } from '../../../auth-session/index.js';
import type {
  AssigneeContext,
  Candidate,
  StepDefinition,
} from '../../../platform/workflow/index.js';
import type {
  ActorContext,
  AssigneeResolver,
  ClosedEvent,
  RecordPolicyAttributes,
  RecordRef,
  StepHookContext,
  WorkflowModulePort,
} from '../../../platform/workflow/ports.js';
import type { Caller } from '../../register/authority.access.js';
import { forbidden, noApprover, requirementNotFound } from '../../register/authority.errors.js';
import { mayConfirm, mayMarkDone } from '../inspection.access.js';
import { actionNotOpen } from '../inspection.errors.js';
import type { ActionRow, AuthorityVisitRepository, VisitRow } from '../inspection.repository.js';
import { ACTION_STEPS } from './action.chain.js';
import { AUTHORITY_ACTION_RECORD_TYPE } from './action.runs.js';

interface Subject {
  readonly action: ActionRow;
  readonly visit: VisitRow;
}

export class AuthorityActionWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(
    private readonly visits: AuthorityVisitRepository,
    private readonly participations: Pick<ParticipationRepository, 'loadParticipation'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly clock: Clock,
  ) {}

  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    await this.subject(tx, record.id, { lock: true });
  }

  classify(): Promise<{ readonly recordClass: 'wsh'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'wsh', contractId: null });
  }

  /** A visit is the project's; the engine already keeps the run inside the project. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    _actor: ActorContext,
  ): Promise<void> {
    await this.subject(tx, record.id);
  }

  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const { action } = await this.subject(tx, record.id);
    return { confidential: false, ownerOrgId: action.assignedOrgId };
  }

  /** Every person of the project whose own seat lets them take this step now. */
  async resolve(
    tx: TenantTransaction,
    step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const id = context.factsPublic['actionId'];
    if (typeof id !== 'string') return [];
    const { action, visit } = await this.subject(tx, id);
    const takes = step.key === ACTION_STEPS.confirm ? mayConfirm : mayMarkDone;
    const seated = await tx
      .select({ userId: projectMembers.userId, organisationId: participants.organisationId })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      .innerJoin(users, eq(users.id, projectMembers.userId))
      .where(
        and(
          eq(projectMembers.projectId, context.projectId),
          isNull(projectMembers.deletedAt),
          isNull(users.deletedAt),
          isNotNull(users.identityId),
        ),
      )
      .orderBy(projectMembers.userId);
    const found: Candidate[] = [];
    // Who marked it done is kept off the confirmation by the chain itself (`actorNot`).
    const unmarked = { ...action, doneBy: null, doneUserIds: [] };
    for (const { userId, organisationId } of seated) {
      const seat = await this.participations.loadParticipation(
        tx,
        action.tenantId,
        userId,
        context.projectId,
      );
      const principal = seat === null ? null : principalFor(seat)?.principal;
      if (!principal || principal.suspended === true) continue;
      const caller: Caller = { principal, projectId: context.projectId };
      if (takes(caller, unmarked, visit)) {
        found.push({ userId, organisationId });
      }
    }
    return found;
  }

  /** A step nobody can take would never open: the change that asks for it is refused. */
  onUnassignable(): Promise<void> {
    return Promise.reject(noApprover());
  }

  /** The one writer of an action's state, whichever screen the answer came from. */
  async onStepDecided(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    // No clock or system outcome ever says work was done.
    if (context.cause.kind !== 'person') throw forbidden();
    const { userId } = context.cause;
    const { action } = await this.subject(tx, context.record.id, { lock: true });
    const done = context.step.key === ACTION_STEPS.fix;
    const sentBack = context.step.outcome === 'rejected';
    const expected = done ? 'open' : 'done';
    if (action.status !== expected) throw actionNotOpen();
    if (!done && !sentBack && action.doneUserIds.includes(userId)) throw forbidden();
    await this.visits.updateAction(
      tx,
      action.id,
      done
        ? {
            status: 'done',
            doneAt: this.clock.now(),
            doneBy: userId,
            doneUserIds: [...new Set([...action.doneUserIds, userId])],
          }
        : sentBack
          ? { status: 'open', doneAt: null, doneBy: null }
          : { status: 'closed', closedAt: this.clock.now(), closedBy: userId },
      userId,
    );
    const verb = done ? 'done' : sentBack ? 'reopened' : 'closed';
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: userId,
      action: `authority_inspection_action.${verb}`,
      recordType: AUTHORITY_ACTION_RECORD_TYPE,
      recordId: action.id,
      after: { verb },
    });
  }

  onClosed(_tx: TenantTransaction, _event: ClosedEvent): Promise<undefined> {
    return Promise.resolve(undefined);
  }

  private async subject(
    tx: TenantTransaction,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<Subject> {
    const action = await this.visits.findActionInScope(tx, id, options);
    if (action === null) throw requirementNotFound();
    const visit = await this.visits.find(tx, action.projectId, action.inspectionId);
    if (visit === null) throw requirementNotFound();
    return { action, visit };
  }
}
