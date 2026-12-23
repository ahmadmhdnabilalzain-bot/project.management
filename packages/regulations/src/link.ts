import { ID, type ParsedEntry, type ParsedFile } from './parse.js';

const ANY_ID = new RegExp(`(?<![\\w-])${ID}(?![\\w-])`, 'g');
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
