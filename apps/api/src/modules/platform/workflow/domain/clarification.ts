import { assertMayActOnStep } from './decide.js';
import type { WorkflowDefinition } from './definition.js';
import { WORKFLOW_RULES, WorkflowRuleError } from './errors.js';
import { violatedRule } from './rules.js';
import { entryFor, newRun } from './stage.js';
import {
  type EngineDeps,
  type Mutable,
  type StepState,
  type Transition,
  type WorkflowState,
  draft,
} from './state.js';
import { pauseClock, resumeClock } from './timers.js';

export interface ClarificationRequestInput {
  readonly stepId: string;
  readonly actorId: string;
  /** Whose step the actor takes as their delegate. */
  readonly actingForId?: string | null | undefined;
  readonly actorOrganisationId: string;
  readonly expectedStepRowVersion?: number | undefined;
  /** The question. */
  readonly comment: string;
}

export interface ClarificationAnswerInput {
  readonly stepId: string;
  readonly actorId: string;
  readonly actorOrganisationId: string;
  readonly expectedStepRowVersion?: number | undefined;
  /** The module's record of the answer. The module has checked that the actor may see it. */
  readonly replyRef: string;
}

const REFERENCE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * An assignee puts a question to the submitter (ADR-0014 D3). It is not a decision: the step stays
 * open in the same cycle, and the clock stops where the template says so.
 */
export function requestClarification(
  current: WorkflowState,
  definition: WorkflowDefinition,
  input: ClarificationRequestInput,
  deps: EngineDeps,
): Transition {
  const { existing, entry } = assertMayActOnStep(current, definition, input, deps);
  const limit = entry.step.clarification?.max;
  if (limit === undefined || existing.awaitingSince !== null) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.outcomeNotAllowed,
      limit === undefined
        ? 'This step does not allow a question to the submitter.'
        : 'A question already waits for its answer.',
      { outcome: 'request_clarification' },
    );
  }
  if (existing.clarifications.filter((item) => item.kind === 'requested').length >= limit) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.clarificationLimit,
      'This step has used every question it allows.',
      { limit },
    );
  }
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
  const { state, step } = editStep(current, input.stepId);
  step.awaitingSince = deps.now;
  step.clarifications.push({
    kind: 'requested',
    at: deps.now.toISOString(),
    by: input.actorId,
    organisationId: input.actorOrganisationId,
    text: input.comment,
  });
  if (entry.step.sla?.pauseOn?.includes('request_clarification') === true) {
    pauseClock(state, step, entry.step, deps);
  }
  return { state, effects: [{ type: 'clarification_requested', stepId: step.id }] };
}

/** The submitting organisation answers: the same step goes on with the time it had left. */
export function answerClarification(
  current: WorkflowState,
  input: ClarificationAnswerInput,
  definition: WorkflowDefinition,
  deps: EngineDeps,
): Transition {
  const existing = current.steps.find((step) => step.id === input.stepId);
  if (existing === undefined) {
    throw new WorkflowRuleError(WORKFLOW_RULES.notFound, 'The workflow step was not found.');
  }
  if (input.actorOrganisationId !== current.submitterOrganisationId) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.notSubmitter,
      'Only the organisation that submitted may answer.',
    );
  }
  assertUnchanged(existing, input.expectedStepRowVersion);
  const pausedAt = existing.awaitingSince;
  if (current.status !== 'open' || existing.status !== 'open' || pausedAt === null) {
    throw new WorkflowRuleError(WORKFLOW_RULES.stepNotOpen, 'No question waits on this step.', {
      status: existing.status,
    });
  }
  if (!REFERENCE.test(input.replyRef)) {
    throw new WorkflowRuleError(WORKFLOW_RULES.referenceInvalid, 'The answer was not found.');
  }
  const { state, step } = editStep(current, input.stepId);
  const entry = entryFor(newRun(state, definition, deps), step.key);
  step.awaitingSince = null;
  step.clarifications.push({
    kind: 'answered',
    at: deps.now.toISOString(),
    by: input.actorId,
    organisationId: input.actorOrganisationId,
    text: input.replyRef,
  });
  resumeClock(state, step, pausedAt, entry.step, deps);
  return { state, effects: [{ type: 'clarification_answered', stepId: step.id }] };
}

function assertUnchanged(step: StepState, expected: number | undefined): void {
  if (expected !== undefined && expected !== step.rowVersion) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.staleVersion,
      'The step changed since you read it.',
      { currentRowVersion: step.rowVersion },
    );
  }
}

/** A working copy with the step's and the instance's versions moved on. */
function editStep(current: WorkflowState, stepId: string) {
  const state: Mutable<WorkflowState> = draft(current);
  const step = state.steps.find((candidate) => candidate.id === stepId);
  if (step === undefined) {
    throw new Error('Unreachable: the caller found the step.');
  }
  step.rowVersion += 1;
  state.rowVersion += 1;
  return { state, step };
}
