import type { WorkflowStepOutcome } from '@pm/contracts';
import { evaluateCondition } from './conditions.js';
import { type FlatStep, type WorkflowDefinition, flattenSteps } from './definition.js';
import { coverable } from './matching.js';
import { buildPlan, eligibleOf, runContext, worstOutcome } from './rules.js';
import {
  type Candidate,
  type CommercialInput,
  type EngineDeps,
  type Mutable,
  type StepState,
  type WorkflowEffect,
  type WorkflowState,
} from './state.js';
import { cancelTimers, closeQuestion, scheduleTimers } from './timers.js';

type MutableState = Mutable<WorkflowState>;
type MutableStep = Mutable<StepState>;

/** One transition in progress: the working copy, its definition and the effects collected so far. */
export interface Run {
  readonly state: MutableState;
  readonly definition: WorkflowDefinition;
  readonly flat: readonly FlatStep[];
  readonly deps: EngineDeps;
  readonly effects: WorkflowEffect[];
}

export function newRun(state: MutableState, definition: WorkflowDefinition, deps: EngineDeps): Run {
  return { state, definition, flat: flattenSteps(definition), deps, effects: [] };
}

export function entryFor(run: Run, key: string): FlatStep {
  const entry = run.flat.find((candidate) => candidate.step.key === key);
  if (entry === undefined) {
    throw new Error(
      `The template has no step "${key}". The pinned definition and the state disagree.`,
    );
  }
  return entry;
}

/** Creates the cycle's step rows, every one `pending` or, when the plan skips it, `skipped`. */
export function createCycleSteps(run: Run, commercial: CommercialInput | undefined): void {
  const { state, definition, deps } = run;
  state.plan = buildPlan(definition, state.factsPublic, commercial);
  state.timers = [];
  state.steps = run.flat.map((entry) => ({
    id: deps.newId(),
    key: entry.step.key,
    stageIndex: entry.stageIndex,
    cycle: state.cycle,
    status: state.plan[entry.step.key] === 'skipped' ? 'skipped' : 'pending',
    candidates: [],
    openedAt: null,
    dueAt: null,
    outcome: null,
    decidedBy: null,
    decidedAt: null,
    remindersFired: 0,
    breachLevel: 0,
    deemedWithheldAt: null,
    awaitingSince: null,
    remainingBusinessMs: null,
    clarifications: [],
    rowVersion: 1,
  }));
  for (const step of state.steps) {
    if (step.status === 'skipped') {
      run.effects.push({ type: 'step_skipped', stepId: step.id });
    }
  }
}

/** Who holds the role of a step now. */
export function resolveStep(run: Run, entry: FlatStep): Promise<readonly Candidate[]> {
  const { state, deps } = run;
  return deps.resolveCandidates(entry.step, {
    recordType: state.recordType,
    instanceId: state.id,
    projectId: state.projectId,
    cycle: state.cycle,
    factsPublic: state.factsPublic,
  });
}

/** Opens a step whose candidates are set, or shows it as one nobody may take. */
function openStep(run: Run, step: MutableStep, entry: FlatStep, stuck: boolean): void {
  const { state, deps } = run;
  step.openedAt = deps.now;
  step.rowVersion += 1;
  if (stuck) {
    step.status = 'unassignable';
    run.effects.push({ type: 'step_unassignable', stepId: step.id });
    return;
  }
  step.status = 'open';
  scheduleTimers(state, step, entry.step, deps);
  run.effects.push({ type: 'step_opened', stepId: step.id });
}

/**
 * The steps about to open that nobody may take: no candidate, or, in a group that could not finish
 * otherwise, no person left once each of the other steps has its own.
 */
function stuckSteps(run: Run, stageIndex: number, opening: readonly MutableStep[]): Set<string> {
  const waiting = opening.map((step) => ({ entry: entryFor(run, step.key), step }));
  const stuck = new Set(
    waiting
      .filter(({ entry, step }) => eligibleOf(run.state, entry, step.candidates).length === 0)
      .map(({ step }) => step.id),
  );
  const covered = coverable(run.state, waiting);
  if (covered.size < decisionsNeeded(run, stageIndex)) {
    for (const step of opening.filter((candidate) => !covered.has(candidate.id))) {
      stuck.add(step.id);
    }
  }
  return stuck;
}

function skips(run: Run, step: MutableStep): boolean {
  const { when } = entryFor(run, step.key).step;
  return (
    run.state.plan[step.key] === 'dynamic' &&
    when !== undefined &&
    !evaluateCondition(when, runContext(run.state))
  );
}

/** Opens one stage: who holds each step is resolved first, because a group is judged as a whole. */
async function openStage(run: Run, stageIndex: number): Promise<void> {
  const pending = run.state.steps.filter(
    (step) => step.stageIndex === stageIndex && step.status === 'pending',
  );
  const skipped = new Set(pending.filter((step) => skips(run, step)));
  const opening = pending.filter((step) => !skipped.has(step));
  for (const step of opening) {
    step.candidates = [...(await resolveStep(run, entryFor(run, step.key)))];
  }
  for (const step of skipped) {
    step.status = 'skipped';
  }
  const stuck = stuckSteps(run, stageIndex, opening);
  for (const step of pending) {
    if (skipped.has(step)) {
      step.rowVersion += 1;
      run.effects.push({ type: 'step_skipped', stepId: step.id });
    } else {
      openStep(run, step, entryFor(run, step.key), stuck.has(step.id));
    }
  }
}

/** Opens the first stage from `fromIndex` that has a step to do. Returns false when there is none, so the instance closes. */
export async function openNextStage(run: Run, fromIndex: number): Promise<boolean> {
  for (let index = fromIndex; index < run.definition.stages.length; index += 1) {
    await openStage(run, index);
    const live = run.state.steps.some(
      (step) =>
        step.stageIndex === index && (step.status === 'open' || step.status === 'unassignable'),
    );
    if (live) {
      return true;
    }
  }
  return false;
}

/** Cancels the steps of the cycle that are still open or blocked, with their timers. A step that never opened is cancelled quietly. */
export function cancelOpenSteps(run: Run, stageIndex?: number): void {
  for (const step of run.state.steps) {
    if (stageIndex !== undefined && step.stageIndex !== stageIndex) {
      continue;
    }
    const wasLive = step.status === 'open' || step.status === 'unassignable';
    if (!wasLive && step.status !== 'pending') {
      continue;
    }
    step.status = 'cancelled';
    step.rowVersion += 1;
    if (step.awaitingSince !== null) {
      closeQuestion(step, entryFor(run, step.key).step, run.deps);
    }
    cancelTimers(run.state, step.id);
    if (wasLive) {
      run.effects.push({ type: 'step_cancelled', stepId: step.id });
    }
  }
}

/**
 * The decisions a stage needs. An `n_of_m` group never needs more than it has members that apply
 * to this cycle, or it would stay open with no open step.
 */
export function decisionsNeeded(run: Run, stageIndex: number): number {
  const stage = run.definition.stages[stageIndex];
  if (stage === undefined || !('group' in stage) || stage.group.join === 'any') {
    return 1;
  }
  const applicable = run.state.steps.filter(
    (step) => step.stageIndex === stageIndex && step.status !== 'skipped',
  ).length;
  const { join } = stage.group;
  return join === 'all' ? applicable : Math.min(join.nOfM, applicable);
}

/** Whether the stage is complete and its result (worst decision by the group's rank, or the single step's outcome). */
export function stageResult(
  run: Run,
  stageIndex: number,
): { readonly done: boolean; readonly outcome: string | null } {
  const stage = run.definition.stages[stageIndex];
  const decided = run.state.steps.filter(
    (step) => step.stageIndex === stageIndex && step.status === 'decided',
  );
  const group = stage !== undefined && 'group' in stage ? stage.group : null;
  const outcome = worstOutcome(
    decided.map((step) => step.outcome ?? ''),
    group,
  );
  return { done: decided.length >= decisionsNeeded(run, stageIndex) && outcome !== null, outcome };
}

export type LastOutcome = WorkflowStepOutcome;
