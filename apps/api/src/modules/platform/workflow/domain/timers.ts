import type { StepDefinition } from './definition.js';
import type { EngineDeps, Mutable, StepState, TimerState, WorkflowState } from './state.js';

type MutableState = Mutable<WorkflowState>;

/**
 * Sets the step's due moment and creates its timers (ADR-0014 D4): a reminder at each share of the
 * time to the due moment, the breach at the due moment, each escalation level after it, and the
 * deemed moment where the step allows one. All dates come from the calendar.
 */
export function scheduleTimers(
  state: MutableState,
  step: Mutable<StepState>,
  definition: StepDefinition,
  deps: EngineDeps,
): void {
  const sla = definition.sla;
  if (sla === undefined) {
    return;
  }
  const opened = deps.now;
  const counted = deps.calendar.addBusinessTime(opened, sla.due);
  const due = sla.dueOnWorkingDay === true ? deps.calendar.endOfWorkingDayFrom(counted) : counted;
  addTimers(state, step, definition, deps, { from: opened, due });
}

/**
 * The timers of a step that falls due at `due`, counted from `from`: a reminder at each share of the
 * time between the two, the breach, then each escalation and the deemed moment after it.
 */
export function addTimers(
  state: MutableState,
  step: Mutable<StepState>,
  definition: StepDefinition,
  deps: EngineDeps,
  { from, due }: { readonly from: Date; readonly due: Date },
): void {
  const sla = definition.sla;
  step.dueAt = due;
  if (sla === undefined) {
    return;
  }
  const add = (kind: TimerState['kind'], level: number, fireAt: Date): void => {
    state.timers.push({
      id: deps.newId(),
      stepId: step.id,
      kind,
      level,
      fireAt,
      status: 'pending',
    });
  };
  for (const reminder of sla.reminders) {
    const span = due.getTime() - from.getTime();
    add('reminder', 0, new Date(from.getTime() + Math.round(span * reminder.fraction)));
  }
  add('breach', 0, due);
  sla.escalation.forEach((level, index) => {
    add('escalation', index + 1, deps.calendar.addBusinessTime(due, level.after));
  });
  if (definition.allowDeemed && sla.deemedAfter !== undefined) {
    add('deemed', 0, deps.calendar.addBusinessTime(due, sla.deemedAfter));
  }
}

/**
 * A step got a later due date. A step has one timer of each kind and level for good, so the ones it
 * has are set again; one it no longer needs is cancelled.
 */
export function rescheduleTimers(
  state: MutableState,
  step: Mutable<StepState>,
  definition: StepDefinition,
  deps: EngineDeps,
  window: { readonly from: Date; readonly due: Date },
): void {
  cancelTimers(state, step.id);
  const known = state.timers.filter((timer) => timer.stepId === step.id);
  const first = state.timers.length;
  addTimers(state, step, definition, deps, window);
  for (const added of state.timers.splice(first)) {
    const old = known.find((timer) => timer.kind === added.kind && timer.level === added.level);
    if (old === undefined) {
      state.timers.push(added);
    } else {
      old.fireAt = added.fireAt;
      old.status = 'pending';
    }
  }
}

/** A step stopped being open: its pending timers must not fire. */
export function cancelTimers(state: MutableState, stepId: string): void {
  for (const timer of state.timers) {
    if (timer.stepId === stepId && timer.status === 'pending') {
      timer.status = 'cancelled';
    }
  }
}
