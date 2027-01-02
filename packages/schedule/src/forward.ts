import type { Node } from './network.js';
import { applies, eventOf, type LagCalendar, linkDay, placedSide, readSide } from './rules.js';

export interface Early {
  /** The first day of the activity, the actual one once it has started. */
  readonly start: number;
  readonly finish: number;
  /** The first day of the work still to do: `start`, except for a started task. */
  readonly remainingStart: number;
}

/** The earliest dates, in dependency order. `floor` is the project start or the data date. */
export function forwardPass(
  nodes: readonly Node[],
  floor: number,
  lagCalendar: LagCalendar,
): ReadonlyMap<Node, Early> {
  const early = new Map<Node, Early>();
  for (const node of nodes) {
    if (node.status === 'done') {
      // `statusOf` guarantees both dates of a finished activity.
      const start = node.actualStart ?? floor;
      early.set(node, { start, finish: node.actualFinish ?? start, remainingStart: start });
      continue;
    }
    let startMin = node.calendar.onOrAfter(floor);
    let finishMin: number | null = null;
    const hold = (side: 'start' | 'finish', day: number): void => {
      if (side === 'start') startMin = Math.max(startMin, day);
      else finishMin = Math.max(finishMin ?? day, day);
    };
    for (const edge of node.into) {
      const from = early.get(edge.from);
      if (from === undefined || !applies(edge)) continue;
      const side = readSide(edge);
      const day = side === 'start' ? from.start : from.finish;
      hold(placedSide(edge), linkDay(edge, eventOf(edge.from, side, day), lagCalendar));
    }
    if (node.startNoEarlierThan !== null && node.status === 'planned') {
      hold('start', node.calendar.onOrAfter(node.startNoEarlierThan));
    }
    if (node.finishNoEarlierThan !== null) {
      hold('finish', node.calendar.onOrAfter(node.finishNoEarlierThan));
    }
    early.set(node, place(node, startMin, finishMin));
  }
  return early;
}

function place(node: Node, startMin: number, finishMin: number | null): Early {
  if (node.kind !== 'task') {
    const day = Math.max(startMin, finishMin ?? startMin);
    return { start: day, finish: day, remainingStart: day };
  }
  const span = node.days - 1;
  const remainingStart =
    finishMin === null ? startMin : Math.max(startMin, node.calendar.shift(finishMin, -span));
  return {
    start: node.actualStart ?? remainingStart,
    finish: node.calendar.shift(remainingStart, span),
    remainingStart,
  };
}
