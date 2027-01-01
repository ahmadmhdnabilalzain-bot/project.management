import { COMMENT_REQUIRED_OUTCOMES, type WorkflowDecisionOutcome } from '@pm/contracts';
import { stepOutcomePermissions, type WorkflowDefinition } from './definition.js';
import { WORKFLOW_RULES, WorkflowRuleError, WorkflowUsageError } from './errors.js';
import { advanceAfterDecision } from './lifecycle.js';
import { violatedRule } from './rules.js';
import { entryFor, newRun } from './stage.js';
import { announceNarrowedSiblings, strandsSibling } from './stranding.js';
import {
  type EngineDeps,
  type StepState,
  type Transition,
  type WorkflowState,
  draft,
} from './state.js';
import { cancelTimers, resumeDueMoment } from './timers.js';

export interface DecideInput {
  readonly stepId: string;
  readonly actorId: string;
  /** The organisation the actor acts for, from the verified session. */
  readonly actorOrganisationId: string;
  /** Whose step the actor takes as their delegate; absent when they act in their own name. */
  readonly actingForId?: string | null | undefined;
  readonly outcome: WorkflowDecisionOutcome;
  readonly signatureEventId?: string | null | undefined;
  /** The step's `row_version` the caller last saw. A mismatch is `STALE_VERSION`. */
  readonly expectedStepRowVersion?: number | undefined;
  /** Why, in the person's words. Some outcomes are refused without it. */
  readonly comment?: string | undefined;
}

/** What anybody acting on a step must satisfy, whatever they then do with it. */
export function assertMayActOnStep(
  current: WorkflowState,
  definition: WorkflowDefinition,
  input: Pick<
    DecideInput,
    'stepId' | 'actorId' | 'actingForId' | 'actorOrganisationId' | 'expectedStepRowVersion'
  >,
  deps: EngineDeps,
): { readonly existing: StepState; readonly entry: ReturnType<typeof entryFor> } {
  const existing = current.steps.find((step) => step.id === input.stepId);
  if (existing === undefined) {
    throw new WorkflowRuleError(WORKFLOW_RULES.notFound, 'The workflow step was not found.');
  }
  const entry = entryFor(newRun(draft(current), definition, deps), existing.key);
  if (existing.openedAt === null) {
    // A step that never opened has no assignees to authorise against; the caller was already authorised for the record.
    throw new WorkflowRuleError(WORKFLOW_RULES.stepNotOpen, 'The step is not open.', {
      status: existing.status,
    });
  }
  const assigned = existing.candidates.some(
    (candidate) =>
      candidate.userId === (input.actingForId ?? input.actorId) &&
      candidate.organisationId === input.actorOrganisationId,
  );
  if (!assigned) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.notAssignee,
      'You are not an assignee of this step.',
    );
  }
  if (
    input.expectedStepRowVersion !== undefined &&
    input.expectedStepRowVersion !== existing.rowVersion
  ) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.staleVersion,
      'The step changed since you read it.',
      {
        currentRowVersion: existing.rowVersion,
      },
    );
  }
  if (current.status !== 'open' || existing.status !== 'open') {
    throw new WorkflowRuleError(WORKFLOW_RULES.stepNotOpen, 'The step is not open.', {
      status: existing.status,
    });
  }
  return { existing, entry };
}

/**
 * Everything that refuses a decision except the signature itself, in the order of
 * docs/api/conventions.md section 6.5: the step must be visible and the actor a candidate (403),
 * then the precondition (409 STALE_VERSION), then the step state (409 STEP_NOT_OPEN), then the
 * business rules (422), each with its own code. Writes nothing, so that a caller can ask before a
 * person signs what would be refused.
 */
export function assertDecisionAllowed(
  current: WorkflowState,
  definition: WorkflowDefinition,
  input: DecideInput & { readonly signed: boolean },
  deps: EngineDeps,
): StepState {
  const { existing, entry } = assertMayActOnStep(current, definition, input, deps);
  if (!stepOutcomePermissions(entry.step).has(input.outcome)) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.outcomeNotAllowed,
      'This outcome is not allowed on this step.',
      {
        outcome: input.outcome,
      },
    );
  }
  if (input.comment === undefined && COMMENT_REQUIRED_OUTCOMES.includes(input.outcome)) {
    throw new WorkflowRuleError(WORKFLOW_RULES.commentRequired, 'This outcome needs a comment.', {
      outcome: input.outcome,
    });
  }
  if (entry.step.signatureRequired && !input.signed) {
    throw new WorkflowRuleError(WORKFLOW_RULES.signatureRequired, 'This step needs a signature.');
  }
  // Delegation cannot launder a maker into a checker: both people are judged.
  const rule =
    violatedRule(current, entry, input.actorId) ??
    (input.actingForId ? violatedRule(current, entry, input.actingForId) : null);
  if (rule !== null) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.segregationOfDuties,
      'A maker-checker rule forbids you from acting on this step.',
      { ruleKey: rule },
    );
  }
  if (strandsSibling(newRun(draft(current), definition, deps), existing, input.actorId)) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.wouldStrandStep,
      'Your decision would leave another step of this stage with nobody who may take it.',
    );
  }
  return existing;
}

/** Records a decision and advances the workflow (ADR-0014 D2, D3, D8). */
export async function decideStep(
  current: WorkflowState,
  definition: WorkflowDefinition,
  input: DecideInput,
  deps: EngineDeps,
): Promise<Transition> {
  const signed = Boolean(input.signatureEventId);
  const existing = assertDecisionAllowed(current, definition, { ...input, signed }, deps);
  if (input.signatureEventId !== undefined && input.signatureEventId !== null) {
    if (deps.verifySignature === undefined) {
      throw new WorkflowUsageError(
        'A decision carried a signature event but no signature verifier is configured.',
      );
    }
    await deps.verifySignature({
      signatureEventId: input.signatureEventId,
      actorId: input.actorId,
      actorOrganisationId: input.actorOrganisationId,
      actingForId: input.actingForId ?? null,
      instanceId: current.id,
      stepId: existing.id,
      cycle: current.cycle,
      outcome: input.outcome,
    });
  }
  const state = draft(current);
  const run = newRun(state, definition, deps);
  const step = state.steps.find((candidate) => candidate.id === input.stepId);
  if (step === undefined) {
    throw new Error('Unreachable: the step was found above.');
  }
  step.status = 'decided';
  step.outcome = input.outcome;
  step.decidedBy = input.actorId;
  step.decidedAt = deps.now;
  step.rowVersion += 1;
  // An open question does not hold back the person who asked it: deciding closes it, and the
  // record keeps the moment the decision was due.
  const { sla } = entryFor(run, step.key).step;
  if (step.awaitingSince !== null && sla !== undefined) {
    resumeDueMoment(step, sla, deps);
  }
  step.awaitingSince = null;
  cancelTimers(state, step.id);
  const decisionId = deps.newId();
  state.decisions.push({
    id: decisionId,
    stepId: step.id,
    stepKey: step.key,
    cycle: state.cycle,
    actorId: input.actorId,
    actingForId: input.actingForId ?? null,
    actorOrganisationId: input.actorOrganisationId,
    outcome: input.outcome,
    signatureEventId: input.signatureEventId ?? null,
    comment: input.comment ?? null,
    hasText: input.comment !== undefined,
    decidedAt: deps.now,
  });
  run.effects.push({ type: 'step_decided', stepId: step.id, decisionId });
  await advanceAfterDecision(run, step.stageIndex, 'user');
  announceNarrowedSiblings(run, step.stageIndex, input.actorId);
  return { state, effects: run.effects };
}
