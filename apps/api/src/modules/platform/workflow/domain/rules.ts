import {
  type Condition,
  type ConditionContext,
  conditionRoots,
  evaluateCondition,
} from './conditions.js';
import {
  DEFAULT_OUTCOME_RANK,
  type FlatStep,
  type GroupDefinition,
  type WorkflowDefinition,
  flattenSteps,
} from './definition.js';
import { WORKFLOW_RULES, WorkflowRuleError } from './errors.js';
import type { Candidate, CommercialInput, PlanEntry, WorkflowState } from './state.js';

/** Context for a condition at start or resubmit, before any step has decided. */
export function startContext(
  factsPublic: WorkflowState['factsPublic'],
  commercial: CommercialInput | undefined,
): ConditionContext {
  return {
    facts: factsPublic,
    ...(commercial === undefined
      ? {}
      : { commercial: commercial.facts, threshold: commercial.thresholds }),
    steps: {},
  };
}

/** The context for a condition read while the cycle runs: facts plus the cycle's decisions so far. */
export function runContext(state: WorkflowState): ConditionContext {
  return {
    facts: state.factsPublic,
    steps: Object.fromEntries(
      state.steps.map((step) => [
        step.key,
        { outcome: step.outcome, decided: step.status === 'decided' },
      ]),
    ),
  };
}

function readsSteps(condition: Condition): boolean {
  return conditionRoots(condition).has('steps');
}

/**
 * Which steps apply to a cycle (ADR-0014 D9). A step without a condition applies. A condition that
 * reads earlier outcomes is decided later, when the stage becomes next. Every other condition,
 * including those over commercial facts, is decided here, once, in the submitter's session.
 */
export function buildPlan(
  definition: WorkflowDefinition,
  factsPublic: WorkflowState['factsPublic'],
  commercial: CommercialInput | undefined,
): Readonly<Record<string, PlanEntry>> {
  const context = startContext(factsPublic, commercial);
  const plan: Record<string, PlanEntry> = {};
  for (const { step } of flattenSteps(definition)) {
    if (step.when === undefined) {
      plan[step.key] = 'applicable';
    } else if (readsSteps(step.when)) {
      plan[step.key] = 'dynamic';
    } else {
      plan[step.key] = evaluateCondition(step.when, context) ? 'applicable' : 'skipped';
    }
  }
  if (Object.values(plan).every((entry) => entry === 'skipped')) {
    throw new WorkflowRuleError(
      WORKFLOW_RULES.noApplicableStep,
      'No step of the workflow template applies to this record.',
    );
  }
  return plan;
}

/** Worst first: a group's result is the decision with the lowest rank number. */
export function worstOutcome(
  outcomes: readonly string[],
  group: GroupDefinition | null,
): string | null {
  const rank: readonly string[] = group?.outcomeRank ?? DEFAULT_OUTCOME_RANK;
  let worst: string | null = null;
  let worstIndex = Number.POSITIVE_INFINITY;
  for (const outcome of outcomes) {
    const index = rank.indexOf(outcome);
    if (index !== -1 && index < worstIndex) {
      worst = outcome;
      worstIndex = index;
    }
  }
  return worst;
}

const ACTOR_OF_STEP = /^step:([a-z][A-Za-z0-9]*)\.actor$/;

/**
 * The users a reference such as `instance.submitter` or `step:prepare.actor` names right now; empty
 * when nobody is named yet. Both read every cycle and every earlier instance of the record, so
 * returning, withdrawing or restarting never frees a maker to check it.
 */
export function resolveActorRef(state: WorkflowState, ref: string): readonly string[] {
  if (ref === 'instance.submitter') {
    return state.submitterIds;
  }
  const key = ACTOR_OF_STEP.exec(ref)?.[1];
  // A rule about the preparing step also bars whoever submitted an earlier instance or cycle,
  // whatever that template called the step. A template cannot say which other steps prepare, so
  // their deciders count only under the step's own name.
  const preparing = state.steps.some((step) => step.key === key && step.stageIndex === 0);
  const submittedBefore = preparing && state.cycle > 1 ? state.submitterIds : [];
  const named = [
    ...state.priorActors.filter(
      (prior) => prior.stepKey === key || (preparing && prior.stepKey === null),
    ),
    ...state.decisions.filter((decision) => decision.stepKey === key),
  ].flatMap((entry) =>
    [entry.actorId, 'actingForId' in entry ? entry.actingForId : null].filter(
      (id): id is string => id !== null,
    ),
  );
  return [...submittedBefore, ...named];
}

/** The maker-checker references that apply to a step: the template's plus the module's extra ones. */
export function constraintRefs(state: WorkflowState, entry: FlatStep): readonly string[] {
  const extra = state.extraConstraints
    .filter((constraint) => constraint.stepKey === entry.step.key)
    .flatMap((constraint) => constraint.actorNot);
  return [...(entry.step.constraints?.actorNot ?? []), ...extra];
}

/** The rule that forbids `actorId` from acting on the step, or null. A reference to a step nobody has decided yet names no one. */
export function violatedRule(
  state: WorkflowState,
  entry: FlatStep,
  actorId: string,
): string | null {
  for (const ref of constraintRefs(state, entry)) {
    if (resolveActorRef(state, ref).includes(actorId)) {
      return ref;
    }
  }
  if (entry.step.distinctActors && entry.group !== null) {
    const sameStage = state.steps.filter(
      (other) => other.stageIndex === entry.stageIndex && other.status === 'decided',
    );
    const actedFor = state.decisions.some(
      (decision) =>
        decision.actingForId === actorId && sameStage.some((other) => other.id === decision.stepId),
    );
    if (actedFor || sameStage.some((other) => other.decidedBy === actorId)) {
      return 'distinct_actors';
    }
  }
  return null;
}

/** The candidates of a step whom no maker-checker rule bars right now: the people who get a work item. */
export function eligibleOf(
  state: WorkflowState,
  entry: FlatStep,
  candidates: readonly Candidate[],
): readonly Candidate[] {
  return candidates.filter((candidate) => violatedRule(state, entry, candidate.userId) === null);
}

export function eligibleCandidates(
  state: WorkflowState,
  definition: WorkflowDefinition,
  stepId: string,
): readonly Candidate[] {
  const step = state.steps.find((candidate) => candidate.id === stepId);
  const entry = flattenSteps(definition).find((candidate) => candidate.step.key === step?.key);
  if (step === undefined || entry === undefined) {
    throw new Error(`Step ${stepId} is not in the instance's current cycle and template.`);
  }
  return eligibleOf(state, entry, step.candidates);
}

/** Whom maker-checker keeps off a step, for a walk along a delegation chain. */
export function barredFrom(state: WorkflowState, entry: FlatStep): (userId: string) => boolean {
  return (userId) => violatedRule(state, entry, userId) !== null;
}
