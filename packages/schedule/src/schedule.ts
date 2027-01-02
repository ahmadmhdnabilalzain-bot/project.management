import { backwardPass, finishValue, freeFloatOf, type Late } from './backward.js';
import { ScheduleError } from './errors.js';
import { type Early, forwardPass } from './forward.js';
import { buildNetwork, type Node } from './network.js';
import type { ActivityResult, ScheduleInput, ScheduleResult } from './types.js';
import { dateOf, dayOf } from './work-days.js';

/**
 * The critical path calculation of a programme (design programme.md §3). Pure and
 * deterministic; throws `ScheduleError` for a programme it refuses.
 */
export function schedule(input: ScheduleInput): ScheduleResult {
  const nodes = buildNetwork(input);
  const lagCalendar = input.lagCalendar ?? 'predecessor';
  const start = dayOf(input.projectStart);
  const dataDay = input.dataDate === undefined ? start : dayOf(input.dataDate);
  const early = forwardPass(nodes, Math.max(start, dataDay), lagCalendar);
  let earlyEnd: number | null = null;
  for (const [node, dates] of early) {
    const value = finishValue(node, dates.finish);
    earlyEnd = earlyEnd === null ? value : Math.max(earlyEnd, value);
  }
  const addWorkingDays = adder(nodes);
  if (earlyEnd === null) return { projectFinish: null, activities: new Map(), addWorkingDays };
  const lateEnd = input.mustFinishBy === undefined ? earlyEnd : dayOf(input.mustFinishBy) * 2 + 1;
  const late = backwardPass(nodes, lateEnd, lagCalendar);

  const activities = new Map<string, ActivityResult>();
  for (const node of nodes) {
    const dates = must(early.get(node));
    const free = node.status === 'done' ? null : freeFloatOf(node, early, earlyEnd, lagCalendar);
    activities.set(node.id, resultOf(node, dates, late.get(node), free));
  }
  // The caller's order, not the order of the calculation.
  const ordered = new Map(input.activities.map((a) => [a.id, must(activities.get(a.id))]));
  return {
    projectFinish: dateOf(Math.floor(earlyEnd / 2)),
    activities: ordered,
    addWorkingDays,
  };
}

/** Both passes fill every node, so a gap is a fault of this package, not of the programme. */
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('The calculation left an activity out.');
  return value;
}

function resultOf(
  node: Node,
  early: Early,
  late: Late | undefined,
  freeFloat: number | null,
): ActivityResult {
  const dates = { earlyStart: dateOf(early.start), earlyFinish: dateOf(early.finish) };
  if (late === undefined) {
    return {
      status: node.status,
      ...dates,
      lateStart: null,
      lateFinish: null,
      totalFloat: null,
      freeFloat: null,
      critical: false,
    };
  }
  const position = (day: number): number => node.calendar.position(day + 1);
  const totalFloat = position(late.finish) - position(early.finish);
  return {
    status: node.status,
    ...dates,
    lateStart: dateOf(node.status === 'started' ? early.start : late.remainingStart),
    lateFinish: dateOf(late.finish),
    totalFloat,
    freeFloat,
    critical: totalFloat <= 0,
  };
}

function adder(nodes: readonly Node[]): ScheduleResult['addWorkingDays'] {
  const calendars = new Map(nodes.map((node) => [node.id, node.calendar]));
  return (activityId, date, days) => {
    const calendar = calendars.get(activityId);
    if (calendar === undefined) {
      throw new ScheduleError('SCHEDULE_INPUT_INVALID', 'Unknown activity.', [activityId]);
    }
    return dateOf(calendar.shift(dayOf(date), days));
  };
}
