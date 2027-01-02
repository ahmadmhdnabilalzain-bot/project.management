/**
 * `clndr_data`: nested `(0||name(attributes)(children))` groups. Only the week and the dated
 * exceptions are read; a day is a working day when it has at least one shift.
 */
import type { IsoDate } from '@pm/progress';
import { ScheduleFileError } from '../errors.js';
import { FILE_LIMITS } from '../limits.js';
import { dayOfSerial } from '../values.js';

interface Group {
  readonly name: string;
  readonly attributes: string;
  readonly children: readonly Group[];
}

export interface WorkPattern {
  readonly weekdaysOff: readonly number[];
  readonly holidays: readonly IsoDate[];
  readonly extraWorkingDays: readonly IsoDate[];
}

const malformed = (): ScheduleFileError =>
  new ScheduleFileError('FILE_MALFORMED', 'A calendar cannot be read.');

function parseGroups(data: string): Group[] {
  if (data.length > FILE_LIMITS.calendarText) {
    throw new ScheduleFileError('FILE_TOO_LARGE', 'A calendar is too long.');
  }
  // Exports pad the nesting with control characters and blanks. Each run is matched once and
  // then looked past: a look-ahead in the pattern would rescan a long run from every character.
  const text = data.replace(/[\s\p{Cc}]+/gu, (run: string, offset: number, all: string) => {
    const next = all[offset + run.length];
    return next === '(' || next === ')' ? '' : run;
  });
  let at = 0;
  const take = (character: string): void => {
    if (text[at] !== character) throw malformed();
    at += 1;
  };
  const until = (character: string): string => {
    const end = text.indexOf(character, at);
    if (end === -1) throw malformed();
    const found = text.slice(at, end);
    at = end;
    return found;
  };
  const group = (depth: number): Group => {
    if (depth > FILE_LIMITS.depth) throw malformed();
    take('(');
    const head = until('(');
    take('(');
    const attributes = until(')');
    take(')');
    take('(');
    const children: Group[] = [];
    while (text[at] === '(') children.push(group(depth + 1));
    take(')');
    take(')');
    return { name: head.slice(head.lastIndexOf('|') + 1), attributes, children };
  };
  const groups: Group[] = [];
  at = text.indexOf('(');
  while (at !== -1 && text[at] === '(') groups.push(group(0));
  return groups;
}

const find = (groups: readonly Group[], name: string): Group | undefined => {
  for (const group of groups) {
    const found = group.name === name ? group : find(group.children, name);
    if (found !== undefined) return found;
  }
  return undefined;
};

const works = (day: Group): boolean => day.children.length > 0;

export function readPattern(data: string): WorkPattern {
  const groups = parseGroups(data);
  const week = find(groups, 'DaysOfWeek');
  if (week === undefined) throw malformed();
  // The file numbers days from Sunday (1); ISO from Monday.
  const weekdaysOff = week.children
    .filter((day) => !works(day))
    .map((day) => ((Number(day.name) + 5) % 7) + 1);
  if (weekdaysOff.some((day) => !Number.isInteger(day))) throw malformed();
  const holidays: IsoDate[] = [];
  const extraWorkingDays: IsoDate[] = [];
  const exceptions = find(groups, 'Exceptions')?.children ?? [];
  if (exceptions.length > FILE_LIMITS.calendarDates) throw malformed();
  for (const exception of exceptions) {
    const date = dayOfSerial(/^d\|(\d+)$/.exec(exception.attributes)?.[1] ?? '');
    if (date === undefined) throw malformed();
    (works(exception) ? extraWorkingDays : holidays).push(date);
  }
  return { weekdaysOff: weekdaysOff.sort((a, b) => a - b), holidays, extraWorkingDays };
}
