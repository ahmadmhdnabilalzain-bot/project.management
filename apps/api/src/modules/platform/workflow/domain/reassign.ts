import type { FlatStep, WorkflowDefinition } from './definition.js';
import { WORKFLOW_RULES, WorkflowRuleError, type WorkflowRule } from './errors.js';
import { eligibleOf } from './rules.js';
import { entryFor, newRun, resolveStep, type Run } from './stage.js';
import {
  type Candidate,
  type EngineDeps,
  type Mutable,
  type StepState,
  type Transition,
  type WorkflowState,
  draft,
} from './state.js';
import { addsNothing, reassignmentStrands } from './stranding.js';
import { scheduleTimers } from './timers.js';

export interface ReassignInput {
  readonly stepId: string;
  /** The step's `row_version` the caller last saw. A mismatch is `STALE_VERSION`. */
  readonly expectedStepRowVersion?: number | undefined;
  /**
   * The caller is not of the step's company and must learn nothing about its staff: nothing is
   * refused for who holds the role, and the step's version moves whatever the outcome.
   */
  readonly neutral?: boolean | undefined;
}

const keyOf = (candidates: readonly Candidate[]): string =>
  candidates
    .map((candidate) => `${candidate.organisationId}:${candidate.userId}`)
    .sort()
    .join(',');

const usersOf = (run: Run, entry: FlatStep, candidates: readonly Candidate[]): string[] =>
  eligibleOf(run.state, entry, candidates).map((candidate) => candidate.userId);

const REFUSALS = {
  [WORKFLOW_RULES.noEligibleAssignee]: 'Nobody who holds the role of this step may take it.',
  [WORKFLOW_RULES.assigneesUnchanged]: 'The role of this step still resolves to the same people.',
  [WORKFLOW_RULES.wouldStrandStep]:
    'This would leave another step of this stage with nobody who may take it.',
} as const satisfies Partial<Record<WorkflowRule, string>>;

/** Why the step cannot go to these people, or null. */
function refusal(
  run: Run,
  entry: FlatStep,
  step: StepState,
  next: StepState,
): keyof typeof REFUSALS | null {
  if (eligibleOf(run.state, entry, next.candidates).length === 0) {
    return WORKFLOW_RULES.noEligibleAssignee;
  }
  if (step.status === 'unassignable') {
    return addsNothing(run, next) ? WORKFLOW_RULES.noEligibleAssignee : null;
  }
  if (keyOf(next.candidates) === keyOf(step.candidates)) {
    return WORKFLOW_RULES.assigneesUnchanged;
  }
  return reassignmentStrands(run, step, next) ? WORKFLOW_RULES.wouldStrandStep : null;
}

/** The open or unassignable step the caller saw, or the refusal that says otherwise. */
function reassignable(current: WorkflowState, input: ReassignInput): StepState {
  const step = current.steps.find((candidate) => candidate.id === input.stepId);
  if (step === undefined) {
    throw new WorkflowRuleError(WORKFLOW_RULES.notFound, 'The workflow step was not found.');
  }
  if (
    input.expectedStepRowVersion !== undefined &&
    input.expectedStepRowVersion !== step.rowVersion
  ) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.staleVersion,
      'The step changed since you read it.',
      { currentRowVersion: step.rowVersion },
    );
  }
  if (current.status !== 'open' || (step.status !== 'open' && step.status !== 'unassignable')) {
    throw new WorkflowRuleError(WORKFLOW_RULES.stepNotOpen, 'The step is not open.', {
      status: step.status,
    });
  }
  return step;
}

/** Gives the step its new people, and says who was not on it before. */
function handOver(
  run: Run,
  entry: FlatStep,
  step: Mutable<StepState>,
  candidates: readonly Candidate[],
): void {
  const held = step.status === 'open' ? usersOf(run, entry, step.candidates) : [];
  step.candidates = [...candidates];
  if (step.status === 'unassignable') {
    step.status = 'open';
    step.openedAt = run.deps.now;
    scheduleTimers(run.state, step, entry.step, run.deps);
    run.effects.push({ type: 'step_opened', stepId: step.id });
    return;
  }
  const added = usersOf(run, entry, candidates).filter((userId) => !held.includes(userId));
  run.effects.push({ type: 'step_reassigned', stepId: step.id, added });
}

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
  const existing = reassignable(current, input);
  const state = draft(current);
  const run = newRun(state, definition, deps);
  const step = state.steps.find((candidate) => candidate.id === existing.id);
  if (step === undefined) {
    throw new Error('Unreachable: the step was found above.');
  }
  const entry = entryFor(run, step.key);
  const candidates = (await resolveStep(run, entry)).filter(
    (candidate) => !state.submitterIds.includes(candidate.userId),
  );
  const next = { ...step, candidates: [...candidates] };
  const refused = refusal(run, entry, step, next);
  if (refused !== null && input.neutral !== true) {
    throw new WorkflowRuleError(refused, REFUSALS[refused]);
  }
  step.rowVersion += 1;
  state.rowVersion += 1;
  if (refused === null || refused === WORKFLOW_RULES.assigneesUnchanged) {
    handOver(run, entry, step, candidates);
  }
  return { state, effects: run.effects };
}
