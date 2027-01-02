import type { Duration, StepDefinition } from './definition.js';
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
  for (const [index, reminder] of sla.reminders.entries()) {
    const span = due.getTime() - opened.getTime();
    add('reminder', index, new Date(opened.getTime() + Math.round(span * reminder.fraction)));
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
    if (timer.stepId === stepId && (timer.status === 'pending' || timer.status === 'paused')) {
      timer.status = 'cancelled';
    }
  }
}

/**
 * Stops the step's clock (ADR-0014 D4): its timers wait, and what is left of the due time is kept.
 * A step that is already overdue stays overdue, so its due moment is not touched.
 */
export function pauseClock(
  state: MutableState,
  step: Mutable<StepState>,
  definition: StepDefinition,
  deps: EngineDeps,
): void {
  const unit = definition.sla?.due.unit;
  if (unit === undefined) {
    return;
  }
  for (const timer of state.timers) {
    // A timer that is already due keeps its moment: the tick judges it as it would have, so a
    // question can never give a late deemed acceptance a fresh date.
    const ahead = timer.fireAt.getTime() > deps.now.getTime();
    if (timer.stepId === step.id && timer.status === 'pending' && ahead) {
      timer.status = 'paused';
    }
  }
  if (step.dueAt !== null && step.dueAt.getTime() > deps.now.getTime()) {
    step.remainingBusinessMs = deps.calendar.businessTimeBetween(deps.now, step.dueAt, unit);
    step.dueAt = null;
  }
}

/**
 * The due moment again, with the business time that was left when the clock stopped, counted from
 * now. Null for a step that was overdue then: its due moment stayed where it was.
 */
export function resumeDueMoment(
  step: Mutable<StepState>,
  sla: NonNullable<StepDefinition['sla']>,
  deps: EngineDeps,
): Date | null {
  if (step.remainingBusinessMs === null) {
    return null;
  }
  const counted = deps.calendar.dueAfterBusinessMs(
    deps.now,
    step.remainingBusinessMs,
    sla.due.unit,
  );
  const due = sla.dueOnWorkingDay === true ? deps.calendar.endOfWorkingDayFrom(counted) : counted;
  step.dueAt = due;
  step.remainingBusinessMs = null;
  return due;
}

/**
 * Closes a question that still waits when its step ends, decided or cancelled: the record keeps the
 * moment the step was due. The caller cancels the step's timers.
 */
export function closeQuestion(
  step: Mutable<StepState>,
  definition: StepDefinition,
  deps: EngineDeps,
): void {
  if (step.awaitingSince !== null && definition.sla !== undefined) {
    resumeDueMoment(step, definition.sla, deps);
  }
  step.awaitingSince = null;
}

/** The clock goes on from now with the business time that was left when it stopped. */
export function resumeClock(
  state: MutableState,
  step: Mutable<StepState>,
  pausedAt: Date,
  definition: StepDefinition,
  deps: EngineDeps,
): void {
  const sla = definition.sla;
  if (sla === undefined) {
    return;
  }
  const { unit } = sla.due;
  const later = (ms: number, measure = unit): Date =>
    deps.calendar.addBusinessMs(deps.now, ms, measure);
  const resumedDue = resumeDueMoment(step, sla, deps);
  // A fire time never changes, here or in the database: a stopped timer is replaced.
  const stopped = state.timers.filter(
    (timer) => timer.stepId === step.id && timer.status === 'paused',
  );
  for (const timer of stopped) {
    timer.status = 'cancelled';
    state.timers.push({
      id: deps.newId(),
      stepId: step.id,
      kind: timer.kind,
      level: timer.level,
      status: 'pending',
      fireAt: resumedFireAt(timer, sla, resumedDue, pausedAt, later, deps),
    });
  }
}

/**
 * When a stopped timer fires now. The breach, the escalations and the deemed moment follow the new
 * due moment by their own durations, as at the step's opening. A reminder, and every timer of a step
 * that was already overdue, keeps the business time it had left, measured in its own unit.
 */
function resumedFireAt(
  timer: TimerState,
  sla: NonNullable<StepDefinition['sla']>,
  resumedDue: Date | null,
  pausedAt: Date,
  later: (ms: number, unit: Duration['unit']) => Date,
  deps: EngineDeps,
): Date {
  const after =
    timer.kind === 'escalation'
      ? sla.escalation[timer.level - 1]?.after
      : timer.kind === 'deemed'
        ? sla.deemedAfter
        : undefined;
  if (resumedDue !== null && timer.kind === 'breach') {
    return resumedDue;
  }
  if (resumedDue !== null && after !== undefined) {
    return deps.calendar.addBusinessTime(resumedDue, after);
  }
  const unit = after?.unit ?? sla.due.unit;
  return later(deps.calendar.businessTimeBetween(pausedAt, timer.fireAt, unit), unit);
}
