import { type Block, ID, type ParsedEntry, type ParsedFile } from './parse.js';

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

  const mirrorOf = mirrored(notes);
  const linked = entries.map((entry): ParsedEntry => {
    const other = byId.get(AS_ENTRY.exec(entry.statement)?.[1] ?? '');
    const borrowed = entry.sourceFrom !== 'entry' && other && other.sources.length > 0;
    const mirror = entry.sourceFrom === 'none' ? mirrorOf(entry.id) : undefined;
    return {
      ...entry,
      ...(mirror ? { sources: [mirror], sourceFrom: 'section' as const } : {}),
      ...(borrowed ? { sources: other.sources, sourceFrom: 'referenced' as const } : {}),
      updates: [...entry.updates, ...(corrections.get(entry.id) ?? [])],
      namedBy: [...(namedBy.get(entry.id) ?? [])].sort(),
    };
  });
  return { entries: linked, notes };
}
