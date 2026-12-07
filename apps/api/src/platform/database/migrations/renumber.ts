import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isSliceId, SLICE_ID_PATTERN } from './drafts.js';
import {
  readJournal,
  serialiseJournal,
  snapshotFileName,
  type Journal,
  type JournalEntry,
} from './migration-journal.js';

/** A drizzle snapshot. Only the chain fields matter here; the rest is carried as is. */
export interface Snapshot {
  id: string;
  prevId: string;
  [key: string]: unknown;
}

export interface RenumberDeps {
  /** The drizzle output folder (`apps/api/drizzle`). */
  readonly drizzleDir: string;
  /** True when the working tree has no uncommitted or untracked changes. */
  readonly isTreeClean: () => Promise<boolean>;
  /**
   * The snapshot the new migration gets: the state of the Drizzle TS schema, with `id` and
   * `prevId` chained to `previous`. Called before anything is written.
   */
  readonly snapshotFor: (
    previous: Snapshot,
    next: { idx: number; name: string },
  ) => Promise<Snapshot>;
}

export interface RenumberResult {
  readonly status: 'renumbered' | 'already-renumbered';
  readonly tag: string;
  /** One line per file touched, ready to print. Empty when nothing changed. */
  readonly changes: readonly string[];
}

/** Raised for a refusal the operator can fix (bad input, dirty tree, inconsistent folder). */
export class RenumberRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RenumberRefusal';
  }
}

const NAME_PATTERN = /^[a-z][a-z0-9_]*$/;

/** `M02-4a` becomes `m02_4a`; the leader can pass a more descriptive `--name`. */
export function defaultMigrationName(sliceId: string): string {
  return sliceId.toLowerCase().replaceAll('-', '_');
}

function padIdx(idx: number): string {
  return String(idx).padStart(4, '0');
}

function readSnapshot(drizzleDir: string, idx: number): Snapshot {
  return JSON.parse(
    readFileSync(join(drizzleDir, 'meta', snapshotFileName(idx)), 'utf8'),
  ) as Snapshot;
}

/**
 * Moves `drafts/<sliceId>.sql` to the next numbered migration: renames the file, writes its
 * snapshot and appends the journal entry with `when` = previous `when` + 1. The journal is the
 * last file written, so a failure before it leaves an orphan SQL file that the journal test
 * reports, never a journal entry without a file.
 *
 * Idempotent: when the draft is gone and the journal already has the migration, it changes
 * nothing and says so. It refuses on a dirty tree, so its change is the only one in the commit.
 */
export async function renumberDraft(
  deps: RenumberDeps,
  sliceId: string,
  nameOverride?: string,
): Promise<RenumberResult> {
  if (!isSliceId(sliceId)) {
    throw new RenumberRefusal(
      `"${sliceId}" is not a slice id (it must match ${String(SLICE_ID_PATTERN)})`,
    );
  }
  const name = nameOverride ?? defaultMigrationName(sliceId);
  if (!NAME_PATTERN.test(name)) {
    throw new RenumberRefusal(`migration name "${name}" must match ${String(NAME_PATTERN)}`);
  }

  const draftPath = join(deps.drizzleDir, 'drafts', `${sliceId}.sql`);
  const journal = readJournal(deps.drizzleDir);
  const existing = journal.entries.find(
    (entry) => /^\d{4}_/.test(entry.tag) && entry.tag.slice('0000_'.length) === name,
  );

  if (!existsSync(draftPath)) {
    if (existing !== undefined && existsSync(join(deps.drizzleDir, `${existing.tag}.sql`))) {
      return { status: 'already-renumbered', tag: existing.tag, changes: [] };
    }
    throw new RenumberRefusal(`no draft drafts/${sliceId}.sql, and no migration named "${name}"`);
  }
  if (existing !== undefined) {
    throw new RenumberRefusal(
      `drafts/${sliceId}.sql exists, but the journal already has ${existing.tag}. Remove the draft or pick another --name`,
    );
  }
  if (!(await deps.isTreeClean())) {
    throw new RenumberRefusal(
      'the working tree has uncommitted or untracked changes: commit or stash them first, so the renumber commit holds only the renumber',
    );
  }

  const last = journal.entries[journal.entries.length - 1];
  if (last === undefined) {
    throw new RenumberRefusal('the journal has no entries; renumbering needs a previous migration');
  }
  const idx = last.idx + 1;
  const tag = `${padIdx(idx)}_${name}`;
  const entry: JournalEntry = {
    idx,
    version: last.version ?? journal.version,
    when: last.when + 1,
    tag,
    breakpoints: last.breakpoints ?? true,
  };
  const snapshot = await deps.snapshotFor(readSnapshot(deps.drizzleDir, last.idx), { idx, name });

  const sqlPath = join(deps.drizzleDir, `${tag}.sql`);
  const snapshotPath = join(deps.drizzleDir, 'meta', snapshotFileName(idx));
  const nextJournal: Journal = { ...journal, entries: [...journal.entries, entry] };

  renameSync(draftPath, sqlPath);
  writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2));
  writeFileSync(join(deps.drizzleDir, 'meta', '_journal.json'), serialiseJournal(nextJournal));

  return {
    status: 'renumbered',
    tag,
    changes: [
      `moved   drafts/${sliceId}.sql -> ${tag}.sql`,
      `wrote   meta/${snapshotFileName(idx)} (id ${snapshot.id}, prevId ${snapshot.prevId})`,
      `updated meta/_journal.json: idx ${String(idx)}, tag ${tag}, when ${String(entry.when)} (previous ${String(last.when)} + 1)`,
    ],
  };
}
