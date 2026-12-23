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
  step.dueAt = due;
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
    const span = due.getTime() - opened.getTime();
    add('reminder', 0, new Date(opened.getTime() + Math.round(span * reminder.fraction)));
  }
  add('breach', 0, due);
  sla.escalation.forEach((level, index) => {
    add('escalation', index + 1, deps.calendar.addBusinessTime(due, level.after));
  });
  if (definition.allowDeemed && sla.deemedAfter !== undefined) {
    add('deemed', 0, deps.calendar.addBusinessTime(due, sla.deemedAfter));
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
