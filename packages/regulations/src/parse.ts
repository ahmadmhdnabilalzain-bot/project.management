import { authoritiesIn } from './authorities.js';
import type { Jurisdiction } from './files.js';

export type Mark = 'V' | 'S' | 'U';

/** A run of lines of one file, word for word. */
export interface Block {
  readonly file: string;
  /** First and last line, counted from 1. */
  readonly lines: readonly [number, number];
  /** The headings above it, outermost first, without the file title. */
  readonly section: readonly string[];
  readonly statement: string;
}

export interface ParsedEntry extends Block {
  readonly id: string;
  readonly jurisdiction: Jurisdiction;
  readonly title: string;
  readonly topic: string;
  readonly topicCode: string;
  readonly authorities: readonly string[];
  /** The weakest mark written in the entry; `U` where none is written. */
  readonly mark: Mark;
  readonly sources: readonly string[];
  readonly sourceFrom: 'entry' | 'referenced' | 'section' | 'none';
  /** The date the reference was read, `YYYY-MM-DD`. */
  readonly readOn: string;
  /** Lines of the reference that change or complete this entry, word for word. */
  readonly updates: readonly string[];
  /** Entries that mention this one. */
  readonly namedBy: readonly string[];
}

export interface ParsedFile {
  readonly entries: readonly ParsedEntry[];
  /** Everything that is neither a heading nor an entry: gap lists, introductions, superseded lists. */
  readonly notes: readonly Block[];
}

const ID = '(?:FED|AUH|AD|DXB|SHJ|AJM|UAQ|RAK|FUJ)(?:-[A-Z0-9]+)*-\\d+';
const DEFINITION = new RegExp(`^(#{1,6} |- \\*\\*|\\*\\*)(${ID})(?![\\w-])`);
const ANY_ID = new RegExp(`(?<![\\w-])${ID}(?![\\w-])`, 'g');
const HEADING = /^(#{1,6}) +(.*)$/;
const SOURCE_LINE = /^(\*\*)?(Source\b|All entries below|Read from)/;
const UPDATE_LINE = /^\*\*Updated in /;
/** A line that is nothing but a bold caption closes an entry written as a paragraph or a bullet. */
const CAPTION = /^\*\*[^*]+\*\*:?$/;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

type Style = 'heading' | 'bold' | 'bullet';

interface Heading {
  readonly level: number;
  readonly text: string;
  /** Lines of the section before its first entry. */
  readonly preamble: string[];
  readonly updates: string[];
  hasEntry: boolean;
}

interface Open {
  readonly id: string | null;
  readonly style: Style;
  readonly first: number;
  last: number;
  readonly headings: readonly Heading[];
}

const styleOf = (prefix: string): Style =>
  prefix.startsWith('#') ? 'heading' : prefix.startsWith('-') ? 'bullet' : 'bold';

function closes(open: Open, line: string): boolean {
  if (open.id === null) return false;
  if (line.trim() === '' || open.style === 'heading') return false;
  if (UPDATE_LINE.test(line) || CAPTION.test(line)) return true;
  return open.style === 'bullet' && !line.startsWith(' ') && !line.startsWith('|');
}

/** The blocks of one file: entries and the notes between them. */
function blocksOf(lines: readonly string[]): { open: Open[]; headings: Heading[] } {
  const blocks: Open[] = [];
  const headings: Heading[] = [];
  let stack: Heading[] = [];
  let open: Open | null = null;

  lines.forEach((line, index) => {
    const definition = DEFINITION.exec(line);
    const heading = HEADING.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      const made = { level, text: heading[2]!.trim(), preamble: [], updates: [], hasEntry: false };
      stack = [...stack.filter((above) => above.level < level)];
      if (!definition) {
        stack.push(made);
        headings.push(made);
        open = null;
        return;
      }
    }
    if (definition) {
      const above = stack.at(-1);
      if (above) above.hasEntry = true;
      open = {
        id: definition[2]!,
        style: styleOf(definition[1]!),
        first: index,
        last: index,
        headings: [...stack],
      };
      blocks.push(open);
      return;
    }
    if (line.trim() === '---') {
      open = null;
      return;
    }
    if (open && closes(open, line)) open = null;
    if (line.trim() === '') return;
    const section = stack.at(-1);
    if (section && UPDATE_LINE.test(line)) section.updates.push(line);
    if (open) {
      open.last = index;
      return;
    }
    if (section && !section.hasEntry) section.preamble.push(line);
    open = { id: null, style: 'bold', first: index, last: index, headings: [...stack] };
    blocks.push(open);
  });
  return { open: blocks, headings };
}

function readOnOf(lines: readonly string[], file: string): string {
  const stated = /(?:Valid as researched on|Valid on|Position at)\s+\**(\d{1,2}) (\w+) (\d{4})/;
  for (const line of lines) {
    const match = stated.exec(line);
    if (!match) continue;
    const month = MONTHS.indexOf(match[2]!) + 1;
    if (month > 0) {
      return `${match[3]!}-${String(month).padStart(2, '0')}-${match[1]!.padStart(2, '0')}`;
    }
  }
  throw new Error(`${file} does not say when it was read`);
}

/** Links as written; a closing bracket belongs to the link only when the link opened it. */
export function linksIn(text: string): string[] {
  const links = (text.match(/https?:\/\/[^\s|<>\]`"]+/g) ?? []).map((found) => {
    let url = found;
    for (;;) {
      const unopened = url.endsWith(')') && url.split(')').length > url.split('(').length;
      if (!unopened && !/[.,;:*·]$/.test(url)) return url;
      url = url.slice(0, -1);
    }
  });
  return [...new Set(links)];
}

function markOf(statement: string): Mark {
  const tags = new Set([...statement.matchAll(/\[([VSU])\b/g)].map((match) => match[1]));
  if (tags.has('U') || tags.size === 0) return 'U';
  return tags.has('S') ? 'S' : 'V';
}

const titleOf = (line: string, id: string): string =>
  line
    .replace(/^(#{1,6} |- )/, '')
    .replaceAll('**', '')
    .replace(id, '')
    .replace(/\[[VSU]\b[^\]]*\]/g, '')
    .replace(/^[\s:·—–-]+/, '')
    .slice(0, 200)
    .trim();

const GENERIC_SECTION = /^(Part [ABC]\b|(Second|Third) pass\b|Added by browser check)/i;

/** The nearest heading that names a subject, without its number. */
function topicOf(section: readonly string[]): string {
  const subject = [...section].reverse().find((text) => !GENERIC_SECTION.test(text));
  return (subject ?? section.at(-1) ?? '').replace(/^\d+[A-Z]?(\.\d+)*\.? +/, '');
}

export function parseReference(
  file: string,
  jurisdiction: Jurisdiction,
  markdown: string,
): ParsedFile {
  const lines = markdown.split('\n');
  const readOn = readOnOf(lines, file);
  const { open } = blocksOf(lines);
  const block = ({ first, last, headings }: Open): Block => ({
    file,
    lines: [first + 1, last + 1],
    section: headings.filter((heading) => heading.level > 1).map((heading) => heading.text),
    statement: lines.slice(first, last + 1).join('\n'),
  });

  const entries = open.flatMap((found): ParsedEntry[] => {
    if (found.id === null) return [];
    const base = block(found);
    const own = linksIn(base.statement);
    const inherited = [...found.headings]
      .reverse()
      .flatMap((heading) => linksIn(heading.preamble.filter((l) => SOURCE_LINE.test(l)).join('\n')));
    return [
      {
        ...base,
        id: found.id,
        jurisdiction,
        title: titleOf(lines[found.first]!, found.id),
        topic: topicOf(base.section),
        topicCode: found.id.split('-').slice(1, -1).join('-'),
        authorities: authoritiesIn([...base.section, lines[found.first]!].join('\n')),
        mark: markOf(base.statement),
        sources: own.length > 0 ? own : [...new Set(inherited)],
        sourceFrom: own.length > 0 ? 'entry' : inherited.length > 0 ? 'section' : 'none',
        readOn,
        updates: [...new Set(found.headings.flatMap((heading) => heading.updates))].filter(
          (update) => !base.statement.includes(update),
        ),
        namedBy: [],
      },
    ];
  });
  return { entries, notes: open.filter((found) => found.id === null).map(block) };
}

const REPLACEMENT_SECTION = /entries replaced|corrections to earlier/i;
const AS_ENTRY = new RegExp(`Source[^\\n]{0,20}\\bas (${ID})`);

/**
 * What needs all the files: "Source: as X", the tables that replace or correct an entry, and which
 * entries mention which.
 */
export function link(files: readonly ParsedFile[]): ParsedFile {
  const entries = files.flatMap((file) => file.entries);
  const notes = files.flatMap((file) => file.notes);
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  if (byId.size !== entries.length) throw new Error('an entry id is defined twice');

  const corrections = new Map<string, string[]>();
  for (const note of notes) {
    if (!note.section.some((heading) => REPLACEMENT_SECTION.test(heading))) continue;
    for (const row of note.statement.split('\n').filter((l) => l.startsWith('|'))) {
      const named = row.split('|')[1]?.match(ANY_ID) ?? [];
      for (const id of named) corrections.set(id, [...(corrections.get(id) ?? []), row]);
    }
  }

  const namedBy = new Map<string, Set<string>>();
  for (const entry of entries) {
    for (const id of entry.statement.match(ANY_ID) ?? []) {
      if (id !== entry.id) namedBy.set(id, (namedBy.get(id) ?? new Set()).add(entry.id));
    }
  }

  const linked = entries.map((entry): ParsedEntry => {
    const other = byId.get(AS_ENTRY.exec(entry.statement)?.[1] ?? '');
    const borrowed = entry.sourceFrom !== 'entry' && other && other.sources.length > 0;
    return {
      ...entry,
      ...(borrowed ? { sources: other.sources, sourceFrom: 'referenced' as const } : {}),
      updates: [...entry.updates, ...(corrections.get(entry.id) ?? [])],
      namedBy: [...(namedBy.get(entry.id) ?? [])].sort(),
    };
  });
  return { entries: linked, notes };
}
