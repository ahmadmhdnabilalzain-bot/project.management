import type { WorkflowDefinition } from './definition.js';
import { advanceAfterDecision } from './lifecycle.js';
import { entryFor, newRun } from './stage.js';
import {
  type DeemedWithheldReason,
  type EngineDeps,
  type Transition,
  type WorkflowState,
  draft,
} from './state.js';
import { cancelTimers, closeQuestion } from './timers.js';

/**
 * A deemed outcome that comes due more than this long ago is not granted: a tick that was down or
 * parked for that long did not warn anyone beforehand either (ADR-0014 Amendment 4).
 */
export const DEEMED_MAX_LATENESS_MS = 24 * 3600_000;

/** Whether the system may record `deemed_accepted` on this step: the template or the contract must provide it (ADR-0014 D5). */
function deemedAllowed(
  definition: WorkflowDefinition,
  state: WorkflowState,
  stepKey: string,
): boolean {
  const entry = definition.stages
    .flatMap((stage) => ('step' in stage ? [stage.step] : stage.group.steps))
    .find((step) => step.key === stepKey);
  if (entry?.allowDeemed !== true) {
    return false;
  }
  return (
    definition.deemedBasis === 'template' ||
    (definition.deemedBasis === 'contract' && state.deemedProvision)
  );
}

/** What keeps a deemed timer from granting anything, besides its lateness. */
export interface HeldBack {
  readonly accessLost: boolean;
  /** A decision taken after the restore point is lost, and must not be overruled by silence. */
  readonly withheldBefore?: Date | undefined;
}

function withheldReason(fireAt: Date, now: Date, held: HeldBack): DeemedWithheldReason | null {
  if (held.accessLost) return 'access_lost';
  if (held.withheldBefore !== undefined && fireAt < held.withheldBefore) return 'restored';
  return now.getTime() - fireAt.getTime() > DEEMED_MAX_LATENESS_MS ? 'late' : null;
}

/**
 * Fires one due timer (ADR-0014 D4, D5). Firing is idempotent: a timer that is no longer pending,
 * or whose step is no longer open, changes nothing. Escalation never approves and never changes
 * the assignee; only a `deemed` timer decides, as the system, and only where deemed approval is provided.
 * A deemed timer grants nothing when it is more than `DEEMED_MAX_LATENESS_MS` late, or was held back
 * because the parties lost sight of the step, or that fell due before `withheldBefore`, the moment a
 * restored database went live: the step stays open and overdue for a person to decide.
 */
export async function fireTimer(
  current: WorkflowState,
  definition: WorkflowDefinition,
  timerId: string,
  deps: EngineDeps,
  held: HeldBack = { accessLost: false },
): Promise<Transition> {
  const timer = current.timers.find((candidate) => candidate.id === timerId);
  if (timer?.status !== 'pending') {
    return { state: current, effects: [] };
  }
  const state = draft(current);
  const run = newRun(state, definition, deps);
  const target = state.timers.find((candidate) => candidate.id === timerId);
  const step = state.steps.find((candidate) => candidate.id === timer.stepId);
  if (target === undefined || step === undefined) {
    return { state: current, effects: [] };
  }
  if (state.status !== 'open' || step.status !== 'open') {
    target.status = 'cancelled';
    return { state, effects: [] };
  }
  target.status = 'fired';
  if (timer.kind === 'reminder') {
    step.remindersFired += 1;
    step.rowVersion += 1;
    run.effects.push({ type: 'reminder_due', stepId: step.id });
  } else if (timer.kind === 'breach' || timer.kind === 'escalation') {
    step.breachLevel = timer.level + 1;
    step.rowVersion += 1;
    run.effects.push({ type: 'sla_breached', stepId: step.id, level: timer.level });
  } else if (!deemedAllowed(definition, state, step.key)) {
    return { state, effects: run.effects };
  } else {
    const reason = withheldReason(timer.fireAt, deps.now, held);
    if (reason !== null) {
      target.status = 'cancelled';
      step.deemedWithheldAt = deps.now;
      step.breachLevel = Math.max(step.breachLevel, 1);
      step.rowVersion += 1;
      run.effects.push({ type: 'deemed_withheld', stepId: step.id, reason });
    } else {
      const stepEntry = entryFor(run, step.key);
      step.status = 'decided';
      step.outcome = 'deemed_accepted';
      step.decidedBy = null;
      step.decidedAt = deps.now;
      step.rowVersion += 1;
      // A timer that was due before a question was asked may still decide: the question ends too.
      closeQuestion(step, stepEntry.step, deps);
      cancelTimers(state, step.id);
      const decisionId = deps.newId();
      state.decisions.push({
        id: decisionId,
        stepId: step.id,
        stepKey: step.key,
        cycle: state.cycle,
        actorId: null,
        actingForId: null,
        actorOrganisationId: null,
        outcome: 'deemed_accepted',
        signatureEventId: null,
        comment: null,
        hasText: false,
        decidedAt: deps.now,
      });
      run.effects.push({ type: 'step_decided', stepId: step.id, decisionId });
      await advanceAfterDecision(run, stepEntry.stageIndex, 'system');
    }
  }
  return { state, effects: run.effects };
}
