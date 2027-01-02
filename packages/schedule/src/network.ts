import { ScheduleError } from './errors.js';
import type { ActivityInput, ActivityKind, LinkInput, LinkType, ScheduleInput } from './types.js';
import { dayOf, WorkDays } from './work-days.js';

export const LIMITS = {
  activities: 20_000,
  links: 60_000,
  calendars: 200,
  days: 20_000,
} as const;

/** An activity with its dates as day numbers and its calendar indexed. */
export interface Node {
  readonly id: string;
  readonly kind: ActivityKind;
  readonly status: 'planned' | 'started' | 'done';
  readonly calendar: WorkDays;
  /** Working days still to plan: the remaining of a started task, 0 for a milestone. */
  readonly days: number;
  readonly startNoEarlierThan: number | null;
  readonly startNoLaterThan: number | null;
  readonly finishNoEarlierThan: number | null;
  readonly finishNoLaterThan: number | null;
  readonly actualStart: number | null;
  readonly actualFinish: number | null;
  readonly into: Edge[];
  readonly out: Edge[];
}

export interface Edge {
  readonly from: Node;
  readonly to: Node;
  readonly type: LinkType;
  readonly lag: number;
}

const invalid = (message: string, id?: string): ScheduleError =>
  new ScheduleError('SCHEDULE_INPUT_INVALID', message, id === undefined ? [] : [id]);

const optionalDay = (date: string | undefined): number | null =>
  date === undefined ? null : dayOf(date);

const wholeDays = (value: number, min: number): boolean =>
  Number.isInteger(value) && value >= min && value <= LIMITS.days;

function calendarsOf(input: ScheduleInput): ReadonlyMap<string, WorkDays> {
  const calendars = new Map<string, WorkDays>();
  for (const calendar of input.calendars) {
    if (calendars.has(calendar.id)) {
      throw new ScheduleError('SCHEDULE_CALENDAR_INVALID', `Calendar ${calendar.id} comes twice.`);
    }
    calendars.set(calendar.id, new WorkDays(calendar));
  }
  return calendars;
}

function statusOf(activity: ActivityInput, dataDay: number | null): Node['status'] {
  const { kind, actualStart, actualFinish, remainingDuration, id } = activity;
  const refuse = (message: string): never => {
    throw new ScheduleError('SCHEDULE_ACTUAL_INVALID', message, [id]);
  };
  const start = optionalDay(actualStart);
  const finish = optionalDay(actualFinish);
  if (start !== null || finish !== null) {
    if (dataDay === null) refuse('An actual date needs a data date.');
    else if ((start ?? 0) > dataDay || (finish ?? 0) > dataDay) {
      refuse('An actual date cannot be after the data date.');
    }
  }
  if (kind !== 'task') {
    const [reached, other] = kind === 'start_milestone' ? [start, finish] : [finish, start];
    if (other !== null)
      refuse('A start milestone is reached by a start, a finish one by a finish.');
    return reached === null ? 'planned' : 'done';
  }
  if (finish !== null) {
    if (start === null || finish < start) refuse('A finish needs a start on or before it.');
    return 'done';
  }
  if (start === null) {
    if (remainingDuration !== undefined) refuse('Only a started task has remaining days.');
    return 'planned';
  }
  if (remainingDuration === undefined || !wholeDays(remainingDuration, 1)) {
    refuse('A started task needs its remaining days, 1 or more.');
  }
  return 'started';
}

function nodeOf(
  activity: ActivityInput,
  calendars: ReadonlyMap<string, WorkDays>,
  dataDay: number | null,
): Node {
  const { id, kind, duration } = activity;
  const calendar = calendars.get(activity.calendarId);
  if (calendar === undefined) throw invalid('An activity names an unknown calendar.', id);
  if (kind === 'task' ? !wholeDays(duration, 1) : duration !== 0) {
    throw invalid('A task takes 1 or more whole days and a milestone takes none.', id);
  }
  const status = statusOf(activity, dataDay);
  const reached = kind === 'start_milestone' ? activity.actualStart : activity.actualFinish;
  const milestoneDate = kind !== 'task' && status === 'done' ? optionalDay(reached) : null;
  return {
    id,
    kind,
    status,
    calendar,
    days: status === 'started' ? (activity.remainingDuration ?? duration) : duration,
    startNoEarlierThan: optionalDay(activity.startNoEarlierThan),
    startNoLaterThan: optionalDay(activity.startNoLaterThan),
    finishNoEarlierThan: optionalDay(activity.finishNoEarlierThan),
    finishNoLaterThan: optionalDay(activity.finishNoLaterThan),
    actualStart: milestoneDate ?? optionalDay(activity.actualStart),
    actualFinish: milestoneDate ?? optionalDay(activity.actualFinish),
    into: [],
    out: [],
  };
}

function connect(links: readonly LinkInput[], nodes: ReadonlyMap<string, Node>): void {
  const seen = new Set<string>();
  for (const link of links) {
    const from = nodes.get(link.predecessorId);
    const to = nodes.get(link.successorId);
    if (from === undefined || to === undefined) {
      throw new ScheduleError('SCHEDULE_LINK_UNKNOWN', 'A link names an unknown activity.');
    }
    if (from === to) {
      throw new ScheduleError('SCHEDULE_LINK_SELF', 'An activity is linked to itself.', [from.id]);
    }
    if (!Number.isInteger(link.lag) || Math.abs(link.lag) > LIMITS.days) {
      throw invalid('A lag is a whole number of days.', to.id);
    }
    const key = JSON.stringify([from.id, to.id, link.type]);
    if (seen.has(key)) {
      throw new ScheduleError('SCHEDULE_LINK_TWICE', 'A link comes twice.', [from.id, to.id]);
    }
    seen.add(key);
    const edge: Edge = { from, to, type: link.type, lag: link.lag };
    from.out.push(edge);
    to.into.push(edge);
  }
}

/** Every predecessor before its successors, or the activities of one cycle. */
function inOrder(nodes: readonly Node[]): Node[] {
  const waiting = new Map(nodes.map((node) => [node, node.into.length]));
  const order = nodes.filter((node) => node.into.length === 0);
  // The list grows while it is walked: the iterator reaches what is appended.
  for (const ready of order) {
    for (const edge of ready.out) {
      const left = (waiting.get(edge.to) ?? 0) - 1;
      waiting.set(edge.to, left);
      if (left === 0) order.push(edge.to);
    }
  }
  if (order.length === nodes.length) return order;
  // What still waits has a predecessor that waits: walking back must come round.
  const stuck = (node: Node): boolean => (waiting.get(node) ?? 0) > 0;
  const path: Node[] = [];
  const visited = new Set<Node>();
  let node = nodes.find(stuck);
  while (node !== undefined && !visited.has(node)) {
    visited.add(node);
    path.push(node);
    node = node.into.find((edge) => stuck(edge.from))?.from;
  }
  const cycle = path.slice(node === undefined ? 0 : path.indexOf(node)).map((n) => n.id);
  throw new ScheduleError('SCHEDULE_CYCLE', 'The links form a circle.', cycle);
}

/** The checked input as a graph, in dependency order. */
export function buildNetwork(input: ScheduleInput): readonly Node[] {
  const tooMany =
    input.activities.length > LIMITS.activities ||
    input.links.length > LIMITS.links ||
    input.calendars.length > LIMITS.calendars;
  if (tooMany) {
    // Each calendar is indexed day by day, so their number is bounded too.
    throw new ScheduleError('SCHEDULE_TOO_LARGE', 'Too many activities, links or calendars.');
  }
  const calendars = calendarsOf(input);
  const dataDay = optionalDay(input.dataDate);
  const nodes = new Map<string, Node>();
  for (const activity of input.activities) {
    if (nodes.has(activity.id)) throw invalid('An activity id comes twice.', activity.id);
    nodes.set(activity.id, nodeOf(activity, calendars, dataDay));
  }
  connect(input.links, nodes);
  return inOrder([...nodes.values()]);
}
