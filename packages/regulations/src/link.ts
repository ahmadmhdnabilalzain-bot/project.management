import { type Block, ID, linksIn, type ParsedEntry, type ParsedFile } from './parse.js';

const ANY_ID = new RegExp(`(?<![\\w-])${ID}(?![\\w-])`, 'g');
const REPLACEMENT_SECTION = /entries replaced|corrections to earlier/i;
/** "Source of every entry FED-FIRE-201 to 255: the mirror above". */
const MIRRORED = /FED-FIRE-(\d+) to (\d+)\)?[^\n]*\bthe mirror above/;
const MIRROR_LINK = /\(mirror\)[^\n]*?(https:\/\/github\.com\/[^\s)]+)/;

/** The ranges of entries the reference says were read in its mirror of the fire code. */
function mirrored(notes: readonly Block[]): (id: string) => string | undefined {
  const text = notes.map((note) => note.statement);
  const link = text.map((part) => MIRROR_LINK.exec(part)?.[1]).find(Boolean);
  const ranges = text.flatMap((part) =>
    part.split('\n').flatMap((line) => {
      const match = MIRRORED.exec(line);
      return match ? [{ from: Number(match[1]), to: Number(match[2]) }] : [];
    }),
  );
  return (id) => {
    const number = id.startsWith('FED-FIRE-') ? Number(id.slice(9)) : Number.NaN;
    return ranges.some((r) => number >= r.from && number <= r.to) ? link : undefined;
  };
}

/** "Source: as X" and "same page as X"; X may be written without its "FED-" prefix. */
const AS_ENTRY = /(?:\bSources?\b[^\n]{0,20}\bas|\bsame page as) ([A-Z][A-Z0-9-]*-\d+)/i;
/** A source that points at what stands before it. */
const AS_BEFORE = /\bSources?:[^\n]{0,10}\b(?:same page|same sources?|as above)\b/i;
const ARABIC_ABOVE = /\bSources?: Arabic text above/;
const ARABIC_LINK = /\bArabic\b[^\n:]{0,20}: (https:\/\/[^\s)]+)/;
/** "Source for all entries in 3.2–3.4: <url>", by the numbers of the headings. */
const FOR_SECTIONS = /Source for all entries in (\d+)\.(\d+)[–-]\1\.(\d+): (https:\/\/\S+)/;
/** "Source for 001 to 014 unless stated: <url>", "Source for FED-G3-002 to 006: the … PDF above". */
const FOR_RANGE =
  /Source for ([A-Z][A-Z0-9-]*-)?(\d+) to (\d+)(?: unless stated)?: (https:\/\/\S+|the [^\n]*?PDF above)/;
const CORRECTION = new RegExp(`^(?:\\*\\*Correction to |#{1,6} ${ID} · Correction to )\`?(${ID})`);

type Sourced = Pick<ParsedEntry, 'sources' | 'sourceFrom'>;

/** Sources the reference gives in words, resolved in the order of each file. */
function sourcesInWords(entries: readonly ParsedEntry[]): Map<string, Sourced> {
  const byId = new Map<string, ParsedEntry>(entries.map((entry) => [entry.id, entry]));
  const resolved = new Map<string, Sourced>();
  const before: ParsedEntry[] = [];
  const sourcesOf = (entry: ParsedEntry | undefined): readonly string[] =>
    entry ? (resolved.get(entry.id) ?? entry).sources : [];

  for (const entry of entries) {
    if (before[0]?.file !== entry.file) before.length = 0;
    if (entry.sourceFrom !== 'entry') {
      const named = AS_ENTRY.exec(entry.statement)?.[1];
      const prefix = entry.id.split('-')[0] ?? '';
      let found: readonly string[] = [];
      if (named !== undefined) {
        found = sourcesOf(byId.get(named) ?? byId.get(`${prefix}-${named}`));
      } else if (AS_BEFORE.test(entry.statement)) {
        found = sourcesOf(before.at(-1));
      } else if (ARABIC_ABOVE.test(entry.statement)) {
        const link = before
          .map((other) => ARABIC_LINK.exec(other.statement)?.[1])
          .findLast(Boolean);
        found = link ? [link] : [];
      }
      if (found.length > 0) resolved.set(entry.id, { sources: found, sourceFrom: 'referenced' });
    }
    before.push(entry);
  }
  return resolved;
}

type Give = (entry: ParsedEntry, sources: readonly string[]) => void;

/** "Source for all entries in 3.2–3.4", by the numbers of the headings. */
function giveToSections(file: ParsedFile, block: Block, give: Give): void {
  const [, major, from, to, url] = FOR_SECTIONS.exec(block.statement) ?? [];
  if (url === undefined) return;
  const inRun = (heading: string): boolean => {
    const [, first, second] = /^(\d+)\.(\d+) /.exec(heading) ?? [];
    return first === major && Number(second) >= Number(from) && Number(second) <= Number(to);
  };
  for (const entry of file.entries.filter((e) => e.section.some(inRun))) {
    give(entry, linksIn(url));
  }
}

/** The link of the PDF named "the … PDF above". */
const pdfAbove = (file: ParsedFile, line: number): readonly string[] =>
  file.entries
    .filter((entry) => entry.lines[0] <= line)
    .map((entry) => entry.sources.filter((url) => url.includes('.pdf')))
    .findLast((found) => found.length > 0) ?? [];

/** "Source for 001 to 014", by the numbers of the ids. */
function giveToIds(file: ParsedFile, block: Block | ParsedEntry, give: Give): void {
  const [, written, from, to, at] = FOR_RANGE.exec(block.statement) ?? [];
  if (at === undefined) return;
  const prefix = written ?? ('id' in block ? block.id.replace(/\d+$/, '') : '');
  const sources = at.startsWith('http') ? linksIn(at) : pdfAbove(file, block.lines[0]);
  for (const entry of file.entries.filter((e) => e.id.startsWith(prefix))) {
    const number = Number(entry.id.slice(prefix.length));
    if (number >= Number(from) && number <= Number(to)) give(entry, sources);
  }
}

/** A source stated once for a run of entries: applied to those that still have none. */
function sourcesOfRuns(
  files: readonly ParsedFile[],
  resolved: Map<string, Sourced>,
): Map<string, Sourced> {
  const give: Give = (entry, sources) => {
    const has = resolved.get(entry.id) ?? entry;
    if (has.sources.length === 0 && sources.length > 0) {
      resolved.set(entry.id, { sources, sourceFrom: 'section' });
    }
  };
  for (const file of files) {
    for (const block of [...file.notes, ...file.entries]) {
      giveToSections(file, block, give);
      giveToIds(file, block, give);
    }
  }
  return resolved;
}

/**
 * What needs all the files: sources given in words, the tables and paragraphs that replace or
 * correct an entry, and which entries mention which.
 */
export function link(files: readonly ParsedFile[]): ParsedFile {
  const entries = files.flatMap((file) => file.entries);
  const notes = files.flatMap((file) => file.notes);
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  if (byId.size !== entries.length) throw new Error('an entry id is defined twice');

  const corrections = new Map<string, string[]>();
  const correct = (id: string, line: string): void =>
    void corrections.set(id, [...(corrections.get(id) ?? []), line]);
  for (const note of notes) {
    if (!note.section.some((heading) => REPLACEMENT_SECTION.test(heading))) continue;
    for (const row of note.statement.split('\n').filter((l) => l.startsWith('|'))) {
      for (const id of row.split('|')[1]?.match(ANY_ID) ?? []) correct(id, row);
    }
  }
  for (const block of [...notes, ...entries]) {
    for (const line of block.statement.split('\n')) {
      const id = CORRECTION.exec(line)?.[1];
      if (id !== undefined) correct(id, line);
    }
  }

  const namedBy = new Map<string, Set<string>>();
  for (const entry of entries) {
    for (const id of entry.statement.match(ANY_ID) ?? []) {
      if (id !== entry.id) namedBy.set(id, (namedBy.get(id) ?? new Set()).add(entry.id));
    }
  }

  const mirrorOf = mirrored(notes);
  const inWords = sourcesOfRuns(files, sourcesInWords(entries));
  const linked = entries.map((entry): ParsedEntry => {
    const found = inWords.get(entry.id);
    const mirror = !found && entry.sourceFrom === 'none' ? mirrorOf(entry.id) : undefined;
    return {
      ...entry,
      ...(mirror ? { sources: [mirror], sourceFrom: 'section' as const } : {}),
      ...found,
      updates: [...new Set([...entry.updates, ...(corrections.get(entry.id) ?? [])])],
      namedBy: [...(namedBy.get(entry.id) ?? [])].sort(),
    };
  });
  return { entries: linked, notes };
}
