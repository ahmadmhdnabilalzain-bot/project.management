/**
 * The link rules (design programme.md §3.2). A predecessor gives an event, the start or the end
 * of a day; a link turns it into the earliest start or finish day of the successor. Both passes
 * and the free float use these functions, so they cannot disagree.
 */
import type { Edge, Node } from './network.js';
import type { ScheduleInput } from './types.js';

export type Side = 'start' | 'finish';

export interface Event {
  readonly at: Side;
  readonly day: number;
}

export type LagCalendar = NonNullable<ScheduleInput['lagCalendar']>;

/** The side of the predecessor a link reads. */
export const readSide = (edge: Edge): Side => (edge.type.startsWith('S') ? 'start' : 'finish');

/** The side of the successor a link places; a milestone has one side whatever the type says. */
export function placedSide(edge: Edge): Side {
  if (edge.to.kind !== 'task') return edge.to.kind === 'start_milestone' ? 'start' : 'finish';
  return edge.type.endsWith('S') ? 'start' : 'finish';
}

/**
 * A link is silent when what it would hold has happened: anything into a finished activity, and
 * start to start into a started one. Finish to start still holds its remaining work.
 */
export function applies(edge: Edge): boolean {
  if (edge.to.status === 'done') return false;
  const startHappened = edge.to.status === 'started' && placedSide(edge) === 'start';
  return !(startHappened && readSide(edge) === 'start');
}

/** Whether a link can still limit how late its predecessor runs: a passed start cannot move. */
export const limitsPredecessor = (edge: Edge): boolean =>
  applies(edge) && !(edge.from.status === 'started' && readSide(edge) === 'start');

/** The event of an activity at `day`, its own start or finish day of the asked side. */
export function eventOf(node: Node, side: Side, day: number): Event {
  if (node.kind === 'task') return { at: side, day };
  return { at: node.kind === 'start_milestone' ? 'start' : 'finish', day };
}

/** The earliest start or finish day the link allows the successor, for one predecessor event. */
export function linkDay(edge: Edge, event: Event, lagCalendar: LagCalendar): number {
  const counted = lagCalendar === 'successor' ? edge.to.calendar : edge.from.calendar;
  const day = counted.shift(event.day, edge.lag);
  const own = edge.to.calendar;
  if (placedSide(edge) === 'start') {
    return event.at === 'finish' ? own.after(day) : own.onOrAfter(day);
  }
  return event.at === 'finish' ? own.onOrAfter(day) : own.before(day);
}
