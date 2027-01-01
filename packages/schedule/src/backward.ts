import { ScheduleError } from './errors.js';
import type { Early } from './forward.js';
import type { Edge, Node } from './network.js';
import {
  eventOf,
  type LagCalendar,
  limitsPredecessor,
  linkDay,
  placedSide,
  readSide,
  type Side,
} from './rules.js';

export interface Late {
  readonly remainingStart: number;
  readonly finish: number;
}

/** A finish as a comparable number: the end of a day comes after its start. */
export const finishValue = (node: Node, day: number): number =>
  day * 2 + (eventOf(node, 'finish', day).at === 'finish' ? 1 : 0);

/** The last own day on which the activity may finish without passing `projectEnd`. */
const boundBy = (node: Node, projectEnd: number): number =>
  node.calendar.lastWhere((day) => finishValue(node, day) <= projectEnd);

/** The last own day of the predecessor's side from which the link still allows `limit`. */
function latestFor(edge: Edge, limit: number, lagCalendar: LagCalendar): number {
  const side = readSide(edge);
  return edge.from.calendar.lastWhere(
    // Past the end of a calendar a rule cannot answer: such a day is too late by definition.
    (day) => withinRange(() => linkDay(edge, eventOf(edge.from, side, day), lagCalendar) <= limit),
  );
}

/** False when the rule runs off the calendar; any other failure is a fault and passes on. */
function withinRange(holds: () => boolean): boolean {
  try {
    return holds();
  } catch (error) {
    if (error instanceof ScheduleError && error.code === 'SCHEDULE_OUT_OF_RANGE') return false;
    throw error;
  }
}

/** The latest dates of everything unfinished, against `projectEnd` (a `finishValue`). */
export function backwardPass(
  nodes: readonly Node[],
  projectEnd: number,
  lagCalendar: LagCalendar,
): ReadonlyMap<Node, Late> {
  const late = new Map<Node, Late>();
  for (const node of [...nodes].reverse()) {
    if (node.status === 'done') continue;
    // One object, not two variables: the type checker cannot follow writes made in `hold`.
    const max: { finish: number; start: number | null } = {
      finish: boundBy(node, projectEnd),
      start: null,
    };
    const hold = (side: Side, day: number): void => {
      if (side === 'finish') max.finish = Math.min(max.finish, day);
      else max.start = Math.min(max.start ?? day, day);
    };
    for (const edge of node.out) {
      const to = late.get(edge.to);
      if (to === undefined || !limitsPredecessor(edge)) continue;
      const limit = placedSide(edge) === 'start' ? to.remainingStart : to.finish;
      hold(readSide(edge), latestFor(edge, limit, lagCalendar));
    }
    if (node.startNoLaterThan !== null && node.status === 'planned') {
      hold('start', node.calendar.onOrBefore(node.startNoLaterThan));
    }
    if (node.finishNoLaterThan !== null) {
      hold('finish', node.calendar.onOrBefore(node.finishNoLaterThan));
    }
    if (node.kind !== 'task') {
      const day = Math.min(max.finish, max.start ?? max.finish);
      late.set(node, { remainingStart: day, finish: day });
      continue;
    }
    const span = node.days - 1;
    const finish =
      max.start === null ? max.finish : Math.min(max.finish, node.calendar.shift(max.start, span));
    late.set(node, { remainingStart: node.calendar.shift(finish, -span), finish });
  }
  return late;
}

/** Working days the activity can slip without moving a successor or the early project finish. */
export function freeFloatOf(
  node: Node,
  early: ReadonlyMap<Node, Early>,
  projectEnd: number,
  lagCalendar: LagCalendar,
): number {
  const own = early.get(node);
  if (own === undefined) return 0;
  const behind = (day: number, latest: number): number =>
    node.calendar.position(latest + 1) - node.calendar.position(day + 1);
  let free = behind(own.finish, boundBy(node, projectEnd));
  for (const edge of node.out) {
    const to = early.get(edge.to);
    if (to === undefined || !limitsPredecessor(edge)) continue;
    const limit = placedSide(edge) === 'start' ? to.remainingStart : to.finish;
    const day = readSide(edge) === 'start' ? own.start : own.finish;
    free = Math.min(free, behind(day, latestFor(edge, limit, lagCalendar)));
  }
  return free;
}
