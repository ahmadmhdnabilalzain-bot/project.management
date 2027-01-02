/**
 * What a decision gives the approval engine (ADR-0014): its row lock, who may answer, and what
 * each transition writes on the record. The answer itself is put on the row by the answer route
 * before the engine decides, in the same transaction: the engine's own decision route cannot name
 * an option, so an approval through it finds none and is refused.
 */
import { and, eq } from 'drizzle-orm';
import { civilDate, dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { WorkingCalendar } from '../../platform/calendar/working-calendar.js';
import {
  clientDecisions,
  clientDecisionUpdates,
  participants,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { RecordGrantService } from '../../platform/grants/record-grant.service.js';
import type { AssigneeContext, Candidate, StepDefinition } from '../platform/workflow/index.js';
import type {
  ActorContext,
  AssigneeResolver,
  ClosedEvent,
  RecordPolicyAttributes,
  RecordRef,
  StepHookContext,
  WorkflowModulePort,
} from '../platform/workflow/ports.js';
import type { DecisionAnswerers } from './decision.answerers.js';
import { answerRequired, noAnswerer, notAllowed, notFound } from './decision.errors.js';
import type { Decision } from './decision.model.js';
import type { DecisionRepository } from './decision.repository.js';
import { DECISION_RECORD_TYPE } from './decision.schema.js';
import type { ApprovalSignatures } from './decision.signing.js';

export interface DecisionWorkflowDependencies {
  readonly repository: DecisionRepository;
  readonly answerers: Pick<DecisionAnswerers, 'of'>;
  readonly grants: Pick<RecordGrantService, 'grantToOpenStep'>;
  readonly calendar: (tx: TenantTransaction) => Promise<WorkingCalendar>;
  readonly clock: Clock;
  readonly signatures: ApprovalSignatures;
}

export class DecisionWorkflow implements WorkflowModulePort, AssigneeResolver {
  constructor(private readonly dependencies: DecisionWorkflowDependencies) {}

  async lockRecord(tx: TenantTransaction, record: RecordRef): Promise<void> {
    await this.dependencies.repository.lock(tx, record.id);
    await this.current(tx, record.id);
  }

  classify(): Promise<{ readonly recordClass: 'grt'; readonly contractId: null }> {
    return Promise.resolve({ recordClass: 'grt', contractId: null });
  }

  /** Row security already hides what the company holds no grant on. */
  async assertCanRead(
    tx: TenantTransaction,
    record: RecordRef,
    _actor: ActorContext,
  ): Promise<void> {
    await this.current(tx, record.id);
  }

  async policyResource(tx: TenantTransaction, record: RecordRef): Promise<RecordPolicyAttributes> {
    const decision = await this.current(tx, record.id);
    return {
      confidential: false,
      ownerOrgId: decision.ownerOrgId,
      ...(decision.disciplineCode === null ? {} : { discipline: decision.disciplineCode }),
      ...(decision.locationPath === null ? {} : { locationPath: decision.locationPath }),
    };
  }

  async resolve(
    tx: TenantTransaction,
    _step: StepDefinition,
    context: AssigneeContext,
  ): Promise<readonly Candidate[]> {
    const id = context.factsPublic['decisionId'];
    const organisationId = context.factsPublic['addressedOrg'];
    if (typeof id !== 'string' || typeof organisationId !== 'string') return [];
    const decision = await this.current(tx, id);
    const users = await this.dependencies.answerers.of(tx, {
      tenantId: decision.tenantId,
      projectId: context.projectId,
      organisationId,
      record: decision,
    });
    return users.map((userId) => ({ userId, organisationId }));
  }

  /** A step nobody can take would never open: the submit is refused instead. */
  onUnassignable(): Promise<void> {
    return Promise.reject(noAnswerer());
  }

  /** The people who are to answer see the decision from now on. */
  async onStepOpened(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    await this.dependencies.grants.grantToOpenStep(
      tx,
      context.cause.kind === 'person' ? { userId: context.cause.userId } : 'workflow_timer',
      { stepId: context.step.id, recordType: DECISION_RECORD_TYPE, recordId: context.record.id },
    );
  }

  async onStepDecided(tx: TenantTransaction, context: StepHookContext): Promise<void> {
    // Only a person decides: nothing is deemed, and the system records no answer.
    if (context.cause.kind !== 'person') throw notAllowed();
    // The engine lets only the step's assignees here: people of the company asked.
    const { userId, organisationId } = context.cause;
    const decision = await this.current(tx, context.record.id);
    const at = this.dependencies.clock.now();
    const returned = context.step.outcome === 'revise_and_resubmit';
    const set = returned
      ? { status: 'returned' }
      : await this.decided(tx, decision, organisationId, at);
    await tx
      .update(clientDecisions)
      .set({ ...set, questionOpenSince: null, updatedBy: userId, updatedAt: at })
      .where(eq(clientDecisions.id, decision.id));
    await tx.insert(clientDecisionUpdates).values({
      tenantId: decision.tenantId,
      projectId: decision.projectId,
      decisionId: decision.id,
      kind: returned ? 'returned' : 'decided',
      orgId: organisationId,
      actorId: userId,
      at,
    });
  }

  /** What a close means was written with the decision, or by the withdrawal that asked for it. */
  onClosed(_tx: TenantTransaction, _event: ClosedEvent): Promise<undefined> {
    return Promise.resolve(undefined);
  }

  private async decided(
    tx: TenantTransaction,
    decision: Decision,
    organisationId: string,
    at: Date,
  ) {
    const answered =
      decision.responseKind === 'choice'
        ? decision.selectedOptionId !== null
        : decision.decisionNote !== null;
    if (!answered) throw answerRequired();
    await this.dependencies.signatures.assertSigned(tx, decision);
    const [seat] = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, decision.projectId),
          eq(participants.organisationId, organisationId),
          eq(participants.status, 'active'),
        ),
      )
      .limit(1);
    const calendar = await this.dependencies.calendar(tx);
    const late = calendar.workingDaysBetween(civilDate(decision.dueOn), dubaiDateOf(at));
    return {
      status: 'decided',
      decidedAt: at,
      decidedForOrgId: organisationId,
      decidedByParticipantId: seat?.id ?? null,
      decidedLateWorkingDays: Math.max(late, 0),
    };
  }

  private async current(tx: TenantTransaction, id: string): Promise<Decision> {
    const decision = await this.dependencies.repository.findById(tx, id);
    if (decision === null) throw notFound();
    return decision;
  }
}
