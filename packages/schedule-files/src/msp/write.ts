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
import { all, find, raw, setChild, spans, splice, splices, type Span } from './xml.js';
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

  let text = bytes.slice(bom.length);
  const minutesPerDay = numberOf(raw(text, spans(text), 'MinutesPerDay')) ?? 480;
  const calendars = calendarIds(text, programme);

  const tasks = required(text, 'Tasks');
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
  if (written !== text.slice(tasks.innerStart, tasks.innerEnd)) {
    text = replaceInner(text, tasks, written);
  }
  text = writeCalendars(text, was.calendars, programme.calendars, calendars.ids);
  text = removeAssignments(text, gone);
  text = writeProject(text, was, programme, original === undefined ? calendars.first : undefined);
  return { bytes: Buffer.from(bom + text, 'latin1'), warnings };
}

function required(text: string, name: string): Span {
  const found = find(spans(text), name);
  if (found === undefined) {
    throw new ScheduleFileError('FILE_CANNOT_HOLD', `The file has no ${name} element.`);
  }
  return found;
}

const replaceInner = (text: string, span: Span, inner: string): string =>
  span.selfClosing
    ? splice(text, span.start, span.end, `<${span.name}>${inner}</${span.name}>`)
    : splice(text, span.innerStart, span.innerEnd, inner);

function calendarIds(text: string, programme: FileProgramme) {
  const known = all(find(spans(text), 'Calendars'), 'Calendar').map((c) => raw(text, c, 'UID'));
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
function writeCalendars(
  text: string,
  was: readonly FileCalendar[],
  now: readonly FileCalendar[],
  ids: ReadonlyMap<string, string>,
): string {
  const before = new Map(was.map((calendar) => [calendar.key, week(calendar)]));
  const changed = now.filter((calendar) => before.get(calendar.key) !== week(calendar));
  if (changed.length === 0) return text;
  const list = required(text, 'Calendars');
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
  return replaceInner(text, list, inner);
}

function removeAssignments(text: string, gone: ReadonlySet<string>): string {
  const dropped = all(find(spans(text), 'Assignments'), 'Assignment').filter((a) =>
    gone.has(raw(text, a, 'TaskUID')),
  );
  return splices(
    text,
    dropped.map((a) => ({ from: a.start, to: a.end, insert: '' })),
  );
}

function writeProject(
  text: string,
  was: FileProgramme,
  now: FileProgramme,
  projectCalendar: string | undefined,
): string {
  const root = spans(text);
  let element = text.slice(root.start, root.end);
  if (now.projectStart !== was.projectStart) {
    element = setChild(element, 'StartDate', dateTime(now.projectStart, '08:00'));
  }
  if (now.dataDate !== was.dataDate) {
    const value = now.dataDate === null ? 'NA' : dateTime(now.dataDate, '08:00');
    element = setChild(element, 'StatusDate', value, ['StatusDate', 'Calendars', 'Tasks']);
  }
  if (projectCalendar !== undefined) {
    element = setChild(element, 'CalendarUID', projectCalendar);
  }
  return splice(text, root.start, root.end, element);
}
