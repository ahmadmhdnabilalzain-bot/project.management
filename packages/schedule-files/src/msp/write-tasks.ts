/** Compares each task and link with the programme and changes only what differs. */
import { ScheduleFileError } from '../errors.js';
import { FILE_LIMITS } from '../limits.js';
import type { FileActivity, FileLink, FileProgramme, FileWarning } from '../model.js';
import { highestId } from '../values.js';
import { attach, newNode, type Outline, type TaskNode } from './outline.js';
import {
  constraintOf,
  dateTime,
  duration,
  ELAPSED_FORMATS,
  LINK_ORDER,
  TASK_ORDER,
  WORKING_DAYS,
} from './write-format.js';
import type { CalculatedDates } from './write.js';
import { all, type Change, escape, raw, setChild, spans, splices } from './xml.js';

export interface TaskWriting {
  readonly outline: Outline;
  readonly was: FileProgramme;
  readonly now: FileProgramme;
  readonly calculated: ReadonlyMap<string, CalculatedDates>;
  readonly minutesPerDay: number;
  /** Calendar key to its UID in the file. */
  readonly calendars: ReadonlyMap<string, string>;
  readonly warnings: FileWarning[];
}

/** By `PredecessorLink/Type`. */
const LINK_CODES = { FF: 0, FS: 1, SF: 2, SS: 3 } as const;
const GAP = '\r\n';

const put = (node: TaskNode, name: string, value: string): void => {
  node.xml = setChild(node.xml, name, value, TASK_ORDER);
};

const idOf = (ids: ReadonlyMap<string, string>, key: string): string => {
  const id = ids.get(key);
  if (id === undefined) {
    throw new ScheduleFileError('FILE_CANNOT_HOLD', 'A reference leads nowhere.');
  }
  return id;
};

/** A number a task may have as its UID; 0 is the project's own. */
const PLAIN_UID = /^[1-9]\d{0,8}$/;

/**
 * The file's UID of every WBS node and activity. A new activity whose code is a free number takes
 * it: a later reading takes the UID for the code, and so finds the same activity again.
 */
function identify({ outline, now, was }: TaskWriting): Map<string, string> {
  const modelled = new Set([...was.wbs, ...was.activities].map((item) => item.key));
  const keys = [...now.wbs, ...now.activities].map((item) => item.key);
  const added = keys.filter((key) => !modelled.has(key));
  if (added.some((key) => outline.nodes.has(key))) {
    throw new ScheduleFileError('FILE_CANNOT_HOLD', 'An activity takes an id of the file.');
  }
  const taken = new Set(outline.nodes.keys());
  const own = new Map<string, string>();
  for (const { key, code } of now.activities) {
    if (!modelled.has(key) && PLAIN_UID.test(code) && !taken.has(code)) {
      own.set(key, code);
      taken.add(code);
    }
  }
  let next = highestId(outline.nodes.keys());
  const free = (): string => {
    do next += 1;
    while (taken.has(String(next)));
    return String(next);
  };
  return new Map(keys.map((key) => [key, modelled.has(key) ? key : (own.get(key) ?? free())]));
}

function addNode(outline: Outline, uid: string, body: string): TaskNode {
  const node = newNode(uid, `<Task><UID>${uid}</UID><ID>${uid}</ID>${body}</Task>`, GAP);
  outline.nodes.set(uid, node);
  return node;
}

/** Hangs a node under its summary task, at its level; its subtree moves with it. */
function place(node: TaskNode, parent: TaskNode): void {
  attach(node, parent);
  node.level = parent.level + 1;
  put(node, 'OutlineLevel', String(node.level));
}

function writeSummaries({ outline, now }: TaskWriting, ids: ReadonlyMap<string, string>): void {
  const byKey = new Map(now.wbs.map((node) => [node.key, node]));
  const ensure = (key: string, seen: ReadonlySet<string>): TaskNode => {
    const uid = idOf(ids, key);
    const found = outline.nodes.get(uid);
    if (found !== undefined) return found;
    const node = byKey.get(key);
    if (node === undefined || seen.has(key) || seen.size > FILE_LIMITS.depth) {
      throw new ScheduleFileError('FILE_CANNOT_HOLD', 'The breakdown does not form a tree.');
    }
    const parent =
      node.parentKey === null ? outline.root : ensure(node.parentKey, new Set([...seen, key]));
    const body =
      `<Name>${escape(node.name)}</Name><WBS>${escape(node.code)}</WBS>` + '<Summary>1</Summary>';
    const added = addNode(outline, uid, body);
    place(added, parent);
    return added;
  };
  for (const node of now.wbs) ensure(node.key, new Set());
}

export function writeTasks(writing: TaskWriting): ReadonlySet<string> {
  const { outline, was, now } = writing;
  const ids = identify(writing);
  writeSummaries(writing, ids);
  const before = new Map(was.activities.map((activity) => [activity.key, activity]));
  for (const activity of now.activities) {
    const old = before.get(activity.key);
    const uid = idOf(ids, activity.key);
    const node = outline.nodes.get(uid) ?? addNode(outline, uid, '');
    if (old?.wbsKey !== activity.wbsKey) {
      const parent =
        activity.wbsKey === null ? outline.root : outline.nodes.get(idOf(ids, activity.wbsKey));
      if (parent === undefined) {
        throw new ScheduleFileError('FILE_CANNOT_HOLD', 'A reference leads nowhere.');
      }
      place(node, parent);
    }
    writeFields(writing, node, activity, old);
    if (activity.code !== (old?.code ?? uid)) {
      // Project has no activity code: a reading of this file takes the UID.
      writing.warnings.push({ code: 'CODE_NOT_KEPT', ref: activity.key });
    }
  }
  const gone = new Set(
    was.activities.map((activity) => activity.key).filter((key) => !ids.has(key)),
  );
  for (const uid of gone) {
    const node = outline.nodes.get(uid);
    if (node !== undefined) node.removed = true;
  }
  writeLinks(writing, ids, gone);
  return gone;
}

function writeFields(
  writing: TaskWriting,
  node: TaskNode,
  activity: FileActivity,
  old: FileActivity | undefined,
): void {
  const { minutesPerDay, calendars, calculated } = writing;
  const changed = (...fields: readonly (keyof FileActivity)[]): boolean =>
    old === undefined || fields.some((field) => activity[field] !== old[field]);
  const date = (name: string, day: string | null, time: '08:00' | '17:00'): void => {
    put(node, name, day === null ? 'NA' : dateTime(day, time));
  };
  if (changed('name')) put(node, 'Name', escape(activity.name));
  if (changed('kind')) put(node, 'Milestone', activity.kind === 'task' ? '0' : '1');
  // One format covers both durations: a changed elapsed task gets both anew, in working days.
  const converted =
    old !== undefined &&
    changed('durationDays', 'remainingDays') &&
    ELAPSED_FORMATS.has(raw(node.xml, spans(node.xml), 'DurationFormat'));
  if (converted) put(node, 'DurationFormat', WORKING_DAYS);
  if (converted || changed('durationDays', 'kind')) {
    put(node, 'Duration', duration(activity.durationDays, minutesPerDay));
  }
  if (changed('calendarKey')) put(node, 'CalendarUID', idOf(calendars, activity.calendarKey));
  if ((converted || changed('remainingDays')) && activity.remainingDays !== null) {
    put(node, 'RemainingDuration', duration(activity.remainingDays, minutesPerDay));
  }
  // A new task states only the actuals it has.
  if (changed('actualStart') && (old !== undefined || activity.actualStart !== null)) {
    date('ActualStart', activity.actualStart, '08:00');
  }
  if (changed('actualFinish') && (old !== undefined || activity.actualFinish !== null)) {
    date('ActualFinish', activity.actualFinish, '17:00');
    // Project keeps these beside the date, and they must agree with it.
    if (activity.actualFinish !== null) {
      put(node, 'RemainingDuration', duration(0, minutesPerDay));
      put(node, 'PercentComplete', '100');
    } else if (old !== undefined) put(node, 'PercentComplete', '0');
  }
  if (
    changed('startNoEarlierThan', 'startNoLaterThan', 'finishNoEarlierThan', 'finishNoLaterThan')
  ) {
    const constraint = constraintOf(activity);
    put(node, 'ConstraintType', String(constraint.type));
    date('ConstraintDate', constraint.date, '08:00');
  }
  const dates = calculated.get(activity.key);
  if (dates === undefined) return;
  date('EarlyStart', dates.earlyStart, '08:00');
  date('EarlyFinish', dates.earlyFinish, '17:00');
  date('LateStart', dates.lateStart, '08:00');
  date('LateFinish', dates.lateFinish, '17:00');
  if (dates.totalFloatDays !== null) {
    // Slack is in tenths of a minute.
    put(node, 'TotalSlack', String(dates.totalFloatDays * minutesPerDay * 10));
  }
}

const keyOf = (link: FileLink): string =>
  `${link.predecessorKey}\t${link.successorKey}\t${link.type}`;

const codeOf = (link: FileLink): string => String(LINK_CODES[link.type]);

/** What changes in one successor's links: applied with one reading of the task. */
interface LinkWork {
  readonly removed: Set<string>;
  readonly lags: Map<string, string>;
  readonly added: string[];
}

/** A link inside its successor: the predecessor's UID and the type code. */
const elementKey = (predecessor: string, type: string): string => `${predecessor}\t${type}`;

function writeLinks(
  { outline, was, now, minutesPerDay }: TaskWriting,
  ids: ReadonlyMap<string, string>,
  gone: ReadonlySet<string>,
): void {
  const lag = (link: FileLink): string => String(link.lagDays * minutesPerDay * 10);
  const before = new Map(was.links.map((link) => [keyOf(link), link]));
  const kept = new Set(now.links.map(keyOf));
  const work = new Map<string, LinkWork>();
  const workOf = (successor: string): LinkWork => {
    const found = work.get(successor) ?? { removed: new Set(), lags: new Map(), added: [] };
    work.set(successor, found);
    return found;
  };
  for (const [key, link] of before) {
    if (kept.has(key) || gone.has(link.successorKey)) continue;
    const at = elementKey(link.predecessorKey, codeOf(link));
    workOf(idOf(ids, link.successorKey)).removed.add(at);
  }
  for (const link of now.links) {
    const old = before.get(keyOf(link));
    if (old?.lagDays === link.lagDays) continue;
    const predecessor = idOf(ids, link.predecessorKey);
    const changes = workOf(idOf(ids, link.successorKey));
    if (old !== undefined) {
      changes.lags.set(elementKey(predecessor, codeOf(link)), lag(link));
      continue;
    }
    changes.added.push(
      `<PredecessorLink><PredecessorUID>${predecessor}</PredecessorUID>` +
        `<Type>${codeOf(link)}</Type><LinkLag>${lag(link)}</LinkLag></PredecessorLink>`,
    );
  }
  for (const [successor, changes] of work) {
    const node = outline.nodes.get(successor);
    if (node === undefined) {
      throw new ScheduleFileError('FILE_CANNOT_HOLD', 'A reference leads nowhere.');
    }
    node.xml = withLinks(node.xml, changes);
  }
}

function withLinks(xml: string, work: LinkWork): string {
  const task = spans(xml);
  const changes: Change[] = [];
  for (const element of all(task, 'PredecessorLink')) {
    const at = elementKey(raw(xml, element, 'PredecessorUID'), raw(xml, element, 'Type') || '1');
    const lag = work.lags.get(at);
    if (work.removed.has(at)) {
      changes.push({ from: element.start, to: element.end, insert: '' });
    } else if (lag !== undefined) {
      const text = xml.slice(element.start, element.end);
      const insert = setChild(text, 'LinkLag', lag, LINK_ORDER);
      changes.push({ from: element.start, to: element.end, insert });
    }
  }
  // A new link goes before what the schema puts after the links, a baseline for one.
  const after = new Set<string>(TASK_ORDER.slice(TASK_ORDER.indexOf('PredecessorLink') + 1));
  const at = task.children.find((child) => after.has(child.name))?.start ?? task.innerEnd;
  changes.push({ from: at, to: at, insert: work.added.join('') });
  return splices(xml, changes);
}
