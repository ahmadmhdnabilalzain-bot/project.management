import {
  type EventContract,
  workflowClosedV1,
  workflowReturnedV1,
  workflowSlaBreachedV1,
  workflowStepDecidedV1,
  workflowStepDeemedWithheldV1,
  workflowStepOpenedV1,
  workflowStepReminderDueV1,
} from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { EventActor, Outbox } from '../../../platform/events/outbox.js';
import { dubaiDateOf } from '../../../platform/calendar/index.js';
import type { Clock } from '../../../platform/events/clock.js';
import {
  type Candidate,
  delegatesOf,
  eligibleCandidates,
  type WorkflowDefinition,
  type WorkflowEffect,
  type WorkflowState,
} from './domain/index.js';
import { flattenSteps } from './domain/definition.js';
import { barredFrom, eligibleOf } from './domain/rules.js';
import type { DelegationRepository } from './persistence/delegation-repository.js';
import type { WorkItemGateway } from './persistence/work-item-gateway.js';
import type { ClassKey } from './persistence/tables.js';

export interface EffectContext {
  readonly key: ClassKey;
  readonly after: WorkflowState;
  /** Null at a submission. */
  readonly before: WorkflowState | null;
  /** The template version the transition ran on: it says whom a maker-checker rule bars. */
  readonly definition: WorkflowDefinition;
  readonly effects: readonly WorkflowEffect[];
  /** Who caused the transition: a person, or the system for a timer. */
  readonly actor: EventActor;
  /** How long after its due moment the timer behind the effects fired; absent for a person's act. */
  readonly lateBySeconds?: number | undefined;
}

/**
 * Turns the pure core's effects into the writes that belong in the same transaction (ADR-0014
 * D4, D8): work items through the definer functions, and thin events through the outbox. The
 * engine sends NO notification itself; the ADR-0015 planner turns these events into notices.
 *
 * Events carry ids, outcome codes, dates and counts only (D6). An event about a CON instance is
 * NOT emitted in slice 1: its existence would tell a non-party that a contract record changed
 * (R9), and the event registry has no CON-class workflow event type yet. Slice 2 adds those
 * types, registered as CON, with the first commercial consumer.
 */
export class EffectApplier {
  constructor(
    private readonly outbox: Outbox,
    private readonly workItems: WorkItemGateway,
    private readonly delegations: DelegationRepository,
    private readonly clock: Clock,
  ) {}

  async apply(tx: TenantTransaction, context: EffectContext): Promise<void> {
    for (const effect of context.effects) {
      await this.applyOne(tx, context, effect);
    }
  }

  private async applyOne(
    tx: TenantTransaction,
    context: EffectContext,
    effect: WorkflowEffect,
  ): Promise<void> {
    const { after } = context;
    switch (effect.type) {
      // The new people of a reassigned step are told as for one that has just opened.
      case 'step_reassigned':
      case 'step_opened': {
        if (effect.type === 'step_reassigned') {
          await this.workItems.close(tx, effect.stepId, 'cancelled');
        }
        const step = await this.handOut(tx, context, effect.stepId);
        const added = effect.type === 'step_reassigned' ? effect.added : null;
        // Nobody new on a reassigned step: nobody is told again that it waits.
        if (added?.length === 0) return;
        await this.emitStep(tx, context, workflowStepOpenedV1, step.id, {
          due_at: step.dueAt === null ? null : step.dueAt.toISOString(),
          ...(added === null ? {} : { new_user_ids: added }),
        });
        return;
      }
      case 'assignees_changed':
        // Only this person's item: the others keep theirs, whatever became of them since.
        await this.workItems.close(tx, effect.stepId, 'cancelled', effect.userId);
        return;
      case 'step_decided': {
        const step = stepOf(after, effect.stepId);
        await this.workItems.close(tx, step.id, 'closed');
        const decision = after.decisions.find((d) => d.id === effect.decisionId);
        await this.emitStep(tx, context, workflowStepDecidedV1, step.id, {
          outcome: decision?.outcome ?? step.outcome,
          decided_by: decision?.actorId === null ? 'system' : 'user',
          ...lateness(context),
        });
        return;
      }
      // The ball changes side: whoever held the step stops seeing it as theirs, the other gets it.
      case 'clarification_requested':
        await this.workItems.close(tx, effect.stepId, 'cancelled');
        await this.handOut(tx, context, effect.stepId);
        return;
      case 'clarification_answered':
        await this.workItems.close(tx, effect.stepId, 'closed');
        await this.handOut(tx, context, effect.stepId);
        return;
      case 'step_cancelled':
        await this.workItems.close(tx, effect.stepId, 'cancelled');
        return;
      case 'reminder_due':
        await this.emitStep(
          tx,
          context,
          workflowStepReminderDueV1,
          effect.stepId,
          lateness(context),
        );
        return;
      case 'sla_breached':
        await this.emitStep(tx, context, workflowSlaBreachedV1, effect.stepId, {
          escalation_level: effect.level,
          ...lateness(context),
        });
        return;
      case 'returned':
        await this.emitInstance(tx, context, workflowReturnedV1, { outcome: effect.outcome });
        return;
      case 'closed':
        await this.emitInstance(tx, context, workflowClosedV1, {
          outcome: after.closeOutcome,
          decisive_outcome: after.decisiveOutcome,
          closed_by: after.closedBy ?? 'user',
          ...(after.closeReasonCode === null ? {} : { reason_code: after.closeReasonCode }),
          ...(after.closeOutcome === 'withdrawn' ? withdrawnSteps(context) : {}),
        });
        return;
      case 'deemed_withheld':
        await this.emitStep(tx, context, workflowStepDeemedWithheldV1, effect.stepId, {
          ...lateness(context),
        });
        return;
      case 'step_skipped':
      case 'step_unassignable':
        // Nothing to hand out and nothing to announce: the plan and the step row record it.
        return;
    }
  }

  /**
   * A work item for each person who may act on the step; a barred candidate gets none. While a
   * question waits, the one item is the submitter's.
   */
  private async handOut(
    tx: TenantTransaction,
    context: EffectContext,
    stepId: string,
  ): Promise<WorkflowState['steps'][number]> {
    const { after } = context;
    const step = stepOf(after, stepId);
    const owners =
      step.awaitingSince === null
        ? await this.withDelegates(tx, context, stepId)
        : [{ userId: after.submitterId, organisationId: after.submitterOrganisationId }];
    for (const owner of new Map(owners.map((c) => [c.userId, c])).values()) {
      await this.workItems.open(tx, {
        key: context.key,
        instanceId: after.id,
        stepId: step.id,
        stepKey: step.key,
        recordType: after.recordType,
        recordId: after.recordId,
        ownerOrganisationId: owner.organisationId,
        ownerUserId: owner.userId,
        dueAt: step.dueAt,
      });
    }
    return step;
  }

  /** The step's people, and whoever of theirs stands in for them today. */
  private async withDelegates(
    tx: TenantTransaction,
    context: EffectContext,
    stepId: string,
  ): Promise<readonly Candidate[]> {
    const { after, definition } = context;
    const owners = eligibleCandidates(after, definition, stepId);
    const step = stepOf(after, stepId);
    const entry = flattenSteps(definition).find((found) => found.step.key === step.key);
    const today = dubaiDateOf(this.clock.now());
    const isBarred = entry === undefined ? undefined : barredFrom(after, entry);
    const standIns: Candidate[] = [];
    for (const organisationId of new Set(step.candidates.map((c) => c.organisationId))) {
      const links = await this.delegations.inForce(tx, organisationId, today, after.templateKey);
      for (const candidate of step.candidates) {
        if (candidate.organisationId !== organisationId) continue;
        for (const userId of delegatesOf(links, candidate.userId, isBarred)) {
          standIns.push({ userId, organisationId });
        }
      }
    }
    return entry === undefined ? owners : [...owners, ...eligibleOf(after, entry, standIns)];
  }

  private async emitStep(
    tx: TenantTransaction,
    context: EffectContext,
    contract: EventContract,
    stepId: string,
    extra: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    if (context.key.recordClass === 'con') {
      return;
    }
    const step = stepOf(context.after, stepId);
    await this.outbox.emit(tx, contract, {
      aggregateId: step.id,
      aggregateVersion: step.rowVersion,
      projectId: context.after.projectId,
      actor: context.actor,
      payload: {
        workflow_instance_id: context.after.id,
        record_ref: { type: context.after.recordType, id: context.after.recordId },
        template_key: context.after.templateKey,
        step_id: step.id,
        step_key: step.key,
        cycle: step.cycle,
        ...extra,
      },
    });
  }

  private async emitInstance(
    tx: TenantTransaction,
    context: EffectContext,
    contract: EventContract,
    extra: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    if (context.key.recordClass === 'con') {
      return;
    }
    const { after } = context;
    await this.outbox.emit(tx, contract, {
      aggregateId: after.id,
      aggregateVersion: after.rowVersion,
      projectId: after.projectId,
      actor: context.actor,
      payload: {
        workflow_instance_id: after.id,
        record_ref: { type: after.recordType, id: after.recordId },
        template_key: after.templateKey,
        cycle: after.cycle,
        ...extra,
      },
    });
  }
}

const lateness = ({ lateBySeconds }: EffectContext): { late_by_seconds?: number } =>
  lateBySeconds === undefined ? {} : { late_by_seconds: lateBySeconds };

function stepOf(state: WorkflowState, stepId: string): WorkflowState['steps'][number] {
  const step = state.steps.find((candidate) => candidate.id === stepId);
  if (step === undefined) {
    throw new Error(`Effect names step ${stepId}, which is not in the instance's current cycle.`);
  }
  return step;
}

/** The steps this withdrawal closed while they were open, for those who held them. */
function withdrawnSteps({ before, effects }: EffectContext) {
  const ids = effects.flatMap((effect) =>
    effect.type === 'step_cancelled' &&
    before?.steps.some((step) => step.id === effect.stepId && step.status === 'open')
      ? [effect.stepId]
      : [],
  );
  return ids.length === 0 ? {} : { withdrawn_step_ids: ids };
}
