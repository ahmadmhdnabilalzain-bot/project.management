import type { WorkflowDefinition } from './definition.js';
import { WORKFLOW_RULES, WorkflowRuleError } from './errors.js';
import { eligibleOf } from './rules.js';
import { entryFor, newRun, resolveStep } from './stage.js';
import {
  type Candidate,
  type EngineDeps,
  type Transition,
  type WorkflowState,
  draft,
} from './state.js';
import { scheduleTimers } from './timers.js';

export interface ReassignInput {
  readonly stepId: string;
  /** The step's `row_version` the caller last saw. A mismatch is `STALE_VERSION`. */
  readonly expectedStepRowVersion?: number | undefined;
}

const keyOf = (candidates: readonly Candidate[]): string =>
  candidates
    .map((candidate) => `${candidate.organisationId}:${candidate.userId}`)
    .sort()
    .join(',');

/**
 * Resolves the role of an open or unassignable step again (ADR-0014 D2), because the people who
 * held it when it opened may have left. Nobody is picked by hand: the step goes to whoever holds
 * the role now, never to who submitted the record. An open step keeps its due date and timers; an
 * unassignable one had none, so its clocks start now.
 */
export async function reassignStep(
  current: WorkflowState,
  definition: WorkflowDefinition,
  input: ReassignInput,
  deps: EngineDeps,
): Promise<Transition> {
  const existing = current.steps.find((step) => step.id === input.stepId);
  if (existing === undefined) {
    throw new WorkflowRuleError(WORKFLOW_RULES.notFound, 'The workflow step was not found.');
  }
  if (
    input.expectedStepRowVersion !== undefined &&
    input.expectedStepRowVersion !== existing.rowVersion
  ) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.staleVersion,
      'The step changed since you read it.',
      { currentRowVersion: existing.rowVersion },
    );
  }
  const unassignable = existing.status === 'unassignable';
  if (current.status !== 'open' || (existing.status !== 'open' && !unassignable)) {
    throw new WorkflowRuleError(WORKFLOW_RULES.stepNotOpen, 'The step is not open.', {
      status: existing.status,
    });
  }
  const state = draft(current);
  const run = newRun(state, definition, deps);
  const step = state.steps.find((candidate) => candidate.id === input.stepId);
  if (step === undefined) {
    throw new Error('Unreachable: the step was found above.');
  }
  const entry = entryFor(run, step.key);
  const candidates = (await resolveStep(run, entry)).filter(
    (candidate) => !state.submitterIds.includes(candidate.userId),
  );
  if (eligibleOf(state, entry, candidates).length === 0) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.noEligibleAssignee,
      'Nobody who holds the role of this step may take it.',
    );
  }
  if (!unassignable && keyOf(candidates) === keyOf(step.candidates)) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.assigneesUnchanged,
      'The role of this step still resolves to the same people.',
    );
  }
  step.candidates = [...candidates];
  step.rowVersion += 1;
  state.rowVersion += 1;
  if (unassignable) {
    step.status = 'open';
    step.openedAt = deps.now;
    scheduleTimers(state, step, entry.step, deps);
    run.effects.push({ type: 'step_opened', stepId: step.id });
  } else {
    run.effects.push({ type: 'step_reassigned', stepId: step.id });
  }
  return { state, effects: run.effects };
}
