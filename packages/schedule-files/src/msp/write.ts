/**
 * The programme written back into the imported Project XML (design programme.md §7.3): what did
 * not change keeps its own characters, so a programme without edits gives back the same bytes.
 * Without an imported file the same steps fill an empty one.
 */
import type { IsoDate } from '@pm/progress';
import type { FileCalendar, FileProgramme, FileWarning } from '../model.js';
import { highestId, numberOf } from '../values.js';
import { readOutline, writeOutline } from './outline.js';
import { readAll } from './read.js';
import { calendarElement, dateTime } from './write-format.js';
import { writeTasks } from './write-tasks.js';
import {
  all,
  type Change,
  childChange,
  find,
  innerChange,
  raw,
  spans,
  splices,
  type Span,
} from './xml.js';
import { ScheduleFileError } from '../errors.js';

export interface CalculatedDates {
  readonly earlyStart: IsoDate;
  readonly earlyFinish: IsoDate;
  readonly lateStart: IsoDate | null;
  readonly lateFinish: IsoDate | null;
  readonly totalFloatDays: number | null;
}

export interface MspExport {
  /** The imported file; without one the whole file is built from the programme. */
  readonly original?: Uint8Array | undefined;
  readonly programme: FileProgramme;
  /** By activity key. */
  readonly calculated?: ReadonlyMap<string, CalculatedDates> | undefined;
}

export interface MspResult {
  readonly bytes: Uint8Array;
  /** What the format cannot carry. */
  readonly warnings: readonly FileWarning[];
}

const BOM = '\u00ef\u00bb\u00bf';

const emptyFile = (projectStart: IsoDate): Uint8Array =>
  new TextEncoder().encode(
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<Project xmlns="http://schemas.microsoft.com/project">',
      '<MinutesPerDay>480</MinutesPerDay>',
      '<CalendarUID>-1</CalendarUID>',
      `<StartDate>${dateTime(projectStart, '08:00')}</StartDate>`,
      '<Calendars></Calendars>',
      '<Tasks></Tasks>',
      '</Project>',
      '',
    ].join('\r\n'),
  );

export function writeMspXml({ original, programme, calculated }: MspExport): MspResult {
  const base = original ?? emptyFile(programme.projectStart);
  const was = readAll(base);
  const bytes = Buffer.from(base).toString('latin1');
  const bom = bytes.startsWith(BOM) ? BOM : '';
  const warnings: FileWarning[] = [];
  if (programme.mustFinishBy !== null) {
    warnings.push({ code: 'MUST_FINISH_NOT_KEPT', ref: '' });
  }

  const text = bytes.slice(bom.length);
  // Parsed once: every edit is a change at an offset of this text, and all are applied together.
  // A file of many elements costs several hundred megabytes for each parse.
  const root = spans(text);
  const minutesPerDay = numberOf(raw(text, root, 'MinutesPerDay')) ?? 480;
  const calendars = calendarIds(text, root, programme);

  const tasks = required(root, 'Tasks');
  const outline = readOutline(text, tasks);
  const gone = writeTasks({
    outline,
    was,
    now: programme,
    calculated: calculated ?? new Map(),
    minutesPerDay,
    calendars: calendars.ids,
    warnings,
  });
  const written = writeOutline(outline);
  const changes: Change[] = [
    ...(written === text.slice(tasks.innerStart, tasks.innerEnd)
      ? []
      : [innerChange(tasks, written)]),
    ...calendarChanges(text, root, was.calendars, programme.calendars, calendars.ids),
    ...assignmentRemovals(text, root, gone),
    ...projectChanges(root, was, programme, original === undefined ? calendars.first : undefined),
  ];
  return { bytes: Buffer.from(bom + splices(text, changes), 'latin1'), warnings };
}

function required(root: Span, name: string): Span {
  const found = find(root, name);
  if (found === undefined) {
    throw new ScheduleFileError('FILE_CANNOT_HOLD', `The file has no ${name} element.`);
  }
  return found;
}

function calendarIds(text: string, root: Span, programme: FileProgramme) {
  const known = all(find(root, 'Calendars'), 'Calendar').map((c) => raw(text, c, 'UID'));
  let next = highestId(known);
  const ids = new Map(
    programme.calendars.map(({ key }) => [key, known.includes(key) ? key : String((next += 1))]),
  );
  return { ids, first: ids.values().next().value };
}

const week = (calendar: FileCalendar): string =>
  JSON.stringify([
    calendar.name,
    calendar.weekdaysOff,
    calendar.holidays,
    calendar.extraWorkingDays,
  ]);

/** A changed calendar is written anew, by itself; so is one that was based on it. */
function calendarChanges(
  text: string,
  root: Span,
  was: readonly FileCalendar[],
  now: readonly FileCalendar[],
  ids: ReadonlyMap<string, string>,
): Change[] {
  const before = new Map(was.map((calendar) => [calendar.key, week(calendar)]));
  const changed = now.filter((calendar) => before.get(calendar.key) !== week(calendar));
  if (changed.length === 0) return [];
  const list = required(root, 'Calendars');
  const elements = all(list, 'Calendar');
  const dirty = new Set(changed.map((calendar) => calendar.key));
  for (let grown = true; grown;) {
    grown = false;
    for (const element of elements) {
      const uid = raw(text, element, 'UID');
      if (!dirty.has(uid) && dirty.has(raw(text, element, 'BaseCalendarUID'))) {
        dirty.add(uid);
        grown = true;
      }
    }
  }
  const rewritten = new Map(
    now
      .filter((calendar) => dirty.has(calendar.key))
      .map((c) => [c.key, calendarElement(c, ids.get(c.key) ?? c.key)]),
  );
  let inner = '';
  let at = list.innerStart;
  for (const element of elements) {
    const uid = raw(text, element, 'UID');
    inner += text.slice(at, element.start);
    inner += rewritten.get(uid) ?? text.slice(element.start, element.end);
    rewritten.delete(uid);
    at = element.end;
  }
  inner += [...rewritten.values()].join('') + text.slice(at, list.innerEnd);
  return [innerChange(list, inner)];
}

function assignmentRemovals(text: string, root: Span, gone: ReadonlySet<string>): Change[] {
  return all(find(root, 'Assignments'), 'Assignment')
    .filter((a) => gone.has(raw(text, a, 'TaskUID')))
    .map((a) => ({ from: a.start, to: a.end, insert: '' }));
}

function projectChanges(
  root: Span,
  was: FileProgramme,
  now: FileProgramme,
  projectCalendar: string | undefined,
): Change[] {
  const changes: Change[] = [];
  if (now.projectStart !== was.projectStart) {
    changes.push(childChange(root, 'StartDate', dateTime(now.projectStart, '08:00')));
  }
  if (now.dataDate !== was.dataDate) {
    const value = now.dataDate === null ? 'NA' : dateTime(now.dataDate, '08:00');
    changes.push(childChange(root, 'StatusDate', value, ['StatusDate', 'Calendars', 'Tasks']));
  }
  if (projectCalendar !== undefined) {
    changes.push(childChange(root, 'CalendarUID', projectCalendar));
  }
  return changes;
}
