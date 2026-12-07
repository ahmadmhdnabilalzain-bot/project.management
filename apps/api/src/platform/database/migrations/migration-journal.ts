import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The drizzle migration journal and the rules the migrator silently relies on.
 *
 * The migrator (drizzle-orm `readMigrationFiles` and `PgDialect.migrate`) reads only
 * `meta/_journal.json` and the `<tag>.sql` files. It applies an entry only if its `when` is
 * greater than the last applied one, so a wrong `when` is skipped without any error. The
 * snapshots are read by `drizzle-kit generate` only, but `db:generate` diffs against the latest
 * one, so each journal entry keeps its snapshot and the chain of `prevId` stays intact.
 */
export interface JournalEntry {
  readonly idx: number;
  readonly tag: string;
  readonly when: number;
  readonly version?: string;
  readonly breakpoints?: boolean;
}

export interface Journal {
  readonly version: string;
  readonly dialect: string;
  readonly entries: readonly JournalEntry[];
}

/** Reads and parses `meta/_journal.json` under a drizzle output folder. */
export function readJournal(drizzleDir: string): Journal {
  return JSON.parse(readFileSync(join(drizzleDir, 'meta', '_journal.json'), 'utf8')) as Journal;
}

/** Serialises a journal exactly as drizzle-kit does: 2-space JSON, no trailing newline. */
export function serialiseJournal(journal: Journal): string {
  return JSON.stringify(journal, null, 2);
}

export function snapshotFileName(idx: number): string {
  return `${String(idx).padStart(4, '0')}_snapshot.json`;
}

/** Returns one message per problem; an empty list means the journal is consistent. */
export function checkJournal(
  entries: readonly JournalEntry[],
  sqlFiles: readonly string[],
  snapshotFiles: readonly string[],
): string[] {
  const problems: string[] = [];
  entries.forEach((entry, position) => {
    const prefix = String(entry.idx).padStart(4, '0');
    if (entry.idx !== position) {
      problems.push(
        `entry ${String(position)} has idx ${String(entry.idx)}: idx must run 0..n-1 with no gaps`,
      );
    }
    if (!entry.tag.startsWith(`${prefix}_`)) {
      problems.push(`tag ${entry.tag} must start with its zero-padded idx ${prefix}_`);
    }
    const previous = entries[position - 1];
    if (previous !== undefined && entry.when <= previous.when) {
      problems.push(
        `${entry.tag}: when ${String(entry.when)} must be greater than ${previous.tag}'s ${String(previous.when)}`,
      );
    }
    if (!sqlFiles.includes(`${entry.tag}.sql`)) {
      problems.push(`journal tag ${entry.tag} has no SQL file`);
    }
    if (!snapshotFiles.includes(snapshotFileName(entry.idx))) {
      problems.push(`journal tag ${entry.tag} has no ${prefix}_snapshot.json`);
    }
  });
  const tags = new Set(entries.map((entry) => entry.tag));
  for (const file of sqlFiles) {
    if (!tags.has(file.replace(/\.sql$/, ''))) {
      problems.push(`SQL file ${file} is not in the journal`);
    }
  }
  return problems;
}
