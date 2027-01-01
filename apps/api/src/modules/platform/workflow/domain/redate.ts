import { WORKFLOW_RULES, WorkflowRuleError } from './errors.js';
import { entryFor, newRun } from './stage.js';
import { draft, type EngineDeps, type Transition, type WorkflowState } from './state.js';
import { rescheduleTimers } from './timers.js';
import type { WorkflowDefinition } from './definition.js';

export interface RedateInput {
  readonly stepId: string;
  /** The new moment the step falls due. */
  readonly dueAt: Date;
  /** The step's `row_version` the caller last saw. A mismatch is `STALE_VERSION`. */
  readonly expectedStepRowVersion?: number | undefined;
}

/**
 * Moves the due date of an open step later (engine request E-1). Its timers are set again, counted
 * from now, and a step that was late is not late any more. A date never
 * moves earlier: the people of the step were told they have until then.
 */
export function redateStep(
  current: WorkflowState,
  definition: WorkflowDefinition,
  input: RedateInput,
  deps: EngineDeps,
): Promise<Transition> {
  const existing = current.steps.find((candidate) => candidate.id === input.stepId);
  if (existing === undefined) {
    return refused(WORKFLOW_RULES.notFound, 'The workflow step was not found.');
  }
  if (
    input.expectedStepRowVersion !== undefined &&
    input.expectedStepRowVersion !== existing.rowVersion
  ) {
    return refused(WORKFLOW_RULES.staleVersion, 'The step changed since you read it.', {
      currentRowVersion: existing.rowVersion,
    });
  }
  if (current.status !== 'open' || existing.status !== 'open') {
    return refused(WORKFLOW_RULES.stepNotOpen, 'The step is not open.', {
      status: existing.status,
    });
  }
  const { dueAt } = input;
  if (existing.dueAt === null || dueAt <= existing.dueAt || dueAt <= deps.now) {
    return refused(
      WORKFLOW_RULES.dueDateNotLater,
      'A due date only moves later, and to a moment still to come.',
    );
  }
  const state = draft(current);
  const run = newRun(state, definition, deps);
  const step = state.steps.find((candidate) => candidate.id === existing.id);
  if (step === undefined) throw new Error('Unreachable: the step was found above.');
  rescheduleTimers(state, step, entryFor(run, step.key).step, deps, {
    from: deps.now,
    due: dueAt,
  });
  step.breachLevel = 0;
  run.effects.push({ type: 'step_redated', stepId: step.id });
  step.rowVersion += 1;
  state.rowVersion += 1;
  return Promise.resolve({ state, effects: run.effects });
}

const refused = (...error: ConstructorParameters<typeof WorkflowRuleError>): Promise<never> =>
  Promise.reject(new WorkflowRuleError(...error));
