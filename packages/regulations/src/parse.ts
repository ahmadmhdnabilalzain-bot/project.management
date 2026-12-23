import { authoritiesIn } from './authorities.js';
import { type Jurisdiction, ONE_EMIRATE_ONLY } from './files.js';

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
  /** Marks written with a qualification, such as "[V, partly read]": shown with the mark. */
  readonly markNotes: readonly string[];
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

export const ID = '(?:FED|AUH|AD|DXB|SHJ|AJM|UAQ|RAK|FUJ)(?:-[A-Z0-9]+)*-\\d+';
const DEFINITION = new RegExp(`^(#{1,6} |- \\*\\*|\\*\\*)(${ID})(?![\\w-])`);
const HEADING = /^(#{1,6}) +(.*)$/;
const SOURCE_LINE =
  /^(\*\*)?(Sources?\b|Common (source|base)|Base document|All entries below|Read (from|on)\b)/;
/** "URL stem used below: E = <url>": the file then writes links as "E + name.pdf". */
const URL_STEM = /URL stem used below: E = (https?:\/\/\S+)/;
const FROM_STEM = /\bE \+ ([^\s;]+?\.pdf)/g;
const UPDATE_PREFIX = '**Updated in ';
/** A line that is nothing but a bold caption closes an entry written as a paragraph or a bullet. */
const group = (match: RegExpExecArray | RegExpMatchArray, at: number): string => match[at] ?? '';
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
  /** Lines about a later pass that follow the entry without being part of its run of lines. */
  readonly after: string[];
}

const styleOf = (prefix: string): Style =>
  prefix.startsWith('#') ? 'heading' : prefix.startsWith('-') ? 'bullet' : 'bold';

function closes(open: Open, line: string): boolean {
  if (open.id === null) return false;
  if (line.trim() === '' || open.style === 'heading') return false;
  // A line about a later pass is the entry's own: its body often goes on after it.
  if (line.startsWith(UPDATE_PREFIX)) return false;
  if (CAPTION.test(line)) return true;
  return open.style === 'bullet' && !/^[ |]/.test(line);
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
      const level = group(heading, 1).length;
      const text = group(heading, 2).trim();
      const made = { level, text, preamble: [], updates: [], hasEntry: false };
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
        id: group(definition, 2),
        style: styleOf(group(definition, 1)),
        first: index,
        last: index,
        headings: [...stack],
        after: [],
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
    // Said of the entry it sits in or follows; of the whole section only when none precedes it.
    if (section && line.startsWith(UPDATE_PREFIX) && (open?.id ?? null) === null) {
      const before = blocks.findLast((b) => b.id !== null && b.headings.includes(section));
      if (before) before.after.push(line);
      else section.updates.push(line);
    }
    if (section && !section.hasEntry && (open?.id ?? null) === null) section.preamble.push(line);
    if (open) {
      open.last = index;
      return;
    }
    open = { id: null, style: 'bold', first: index, last: index, headings: [...stack], after: [] };
    blocks.push(open);
  });
  return { open: blocks, headings };
}

function readOnOf(lines: readonly string[], file: string): string {
  const stated = /(?:Valid as researched on|Valid on|Position at)\s+\**(\d{1,2}) (\w+) (\d{4})/;
  for (const line of lines) {
    const match = stated.exec(line);
    if (!match) continue;
    const month = MONTHS.indexOf(group(match, 2)) + 1;
    if (month > 0) {
      const day = group(match, 1).padStart(2, '0');
      return `${group(match, 3)}-${String(month).padStart(2, '0')}-${day}`;
    }
  }
  throw new Error(`${file} does not say when it was read`);
}

/** The source lines of an introduction, each with a link written on the line after it. */
const sourceLines = (preamble: readonly string[]): string =>
  preamble
    .filter((line, at) => {
      const before = preamble[at - 1];
      return SOURCE_LINE.test(line) || (line.startsWith('http') && SOURCE_LINE.test(before ?? ''));
    })
    .join('\n');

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
    .replace(/\[[VSU]\b[^[\]]*\]/g, '')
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
  const stem = URL_STEM.exec(markdown)?.[1];
  const linksOf = (text: string): string[] =>
    linksIn(stem ? text.replace(FROM_STEM, (_, name: string) => `${stem}${name}`) : text);
  const block = ({ first, last, headings }: Open): Block => ({
    file,
    lines: [first + 1, last + 1],
    section: headings.filter((heading) => heading.level > 1).map((heading) => heading.text),
    statement: lines.slice(first, last + 1).join('\n'),
  });

  const entries = open.flatMap((found): ParsedEntry[] => {
    if (found.id === null) return [];
    const base = block(found);
    const own = linksOf(base.statement);
    const inherited = [...found.headings]
      .reverse()
      .flatMap((heading) => linksOf(sourceLines(heading.preamble)));
    return [
      {
        ...base,
        id: found.id,
        jurisdiction: ONE_EMIRATE_ONLY.get(found.id) ?? jurisdiction,
        title: titleOf(lines[found.first] ?? '', found.id),
        topic: topicOf(base.section),
        topicCode: found.id.split('-').slice(1, -1).join('-'),
        authorities: authoritiesIn([...base.section, lines[found.first] ?? ''].join('\n')),
        mark: markOf(base.statement),
        markNotes: [...new Set(base.statement.match(/\[[VSU]\b[^[\]\n]+\]/g) ?? [])],
        sources: own.length > 0 ? own : [...new Set(inherited)],
        sourceFrom: own.length > 0 ? 'entry' : inherited.length > 0 ? 'section' : 'none',
        readOn,
        updates: [
          ...new Set([
            ...found.headings.flatMap((heading) => heading.updates),
            ...base.statement.split('\n').filter((line) => line.startsWith(UPDATE_PREFIX)),
            ...found.after,
          ]),
        ],
        namedBy: [],
      },
    ];
  });
  return { entries, notes: open.filter((found) => found.id === null).map(block) };
}
