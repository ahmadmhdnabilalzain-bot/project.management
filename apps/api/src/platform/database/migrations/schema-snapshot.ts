import { execFile } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import { tablesTouchedByStatements } from './draft-tables.js';
import { readDrafts } from './drafts.js';
import { snapshotFileName } from './migration-journal.js';
import type { Snapshot } from './renumber.js';

const run = promisify(execFile);
const GENERATE_TIMEOUT_MS = 120_000;
const MAX_BUFFER = 8 * 1024 * 1024;
const NO_CHANGES = 'No schema changes, nothing to migrate';

export interface SchemaSnapshotOptions {
  /** `apps/api`: where `drizzle-kit` and the Drizzle TS schema live. */
  readonly apiDir: string;
  /** `apps/api/drizzle`. */
  readonly drizzleDir: string;
  /** Path of the Drizzle schema entry, relative to `apiDir`. */
  readonly schemaPath: string;
  /** The command that runs drizzle-kit; overridable in tests. */
  readonly drizzleKit?: readonly [string, ...string[]];
}

/**
 * Removes from the scratch copy's latest snapshot every table a waiting draft creates or alters.
 * drizzle-kit then sees them as new, and never stops to ask "renamed or created?" (which it does
 * when a draft drops and adds columns of one table, and needs a TTY). The result is the same: the
 * new snapshot takes these tables from the TS schema, and their SQL is the draft, not drizzle's.
 */
function forgetDraftTables(drizzleDir: string, copy: string, previousIdx: number): void {
  const touched = new Set(
    readDrafts(join(drizzleDir, 'drafts')).flatMap((draft) => [
      ...tablesTouchedByStatements(draft.statements),
    ]),
  );
  if (touched.size === 0) return;
  const path = join(copy, 'meta', snapshotFileName(previousIdx));
  const snapshot = JSON.parse(readFileSync(path, 'utf8')) as { tables: Record<string, unknown> };
  const tables = Object.fromEntries(
    Object.entries(snapshot.tables).filter(([name]) => !touched.has(name)),
  );
  writeFileSync(path, JSON.stringify({ ...snapshot, tables }, null, 2));
}

/**
 * The snapshot a renumbered migration gets: the current state of the Drizzle TS schema, chained
 * to the previous snapshot. `drizzle-kit generate` is run in a throw-away copy of the migration
 * folder, so the real folder is never touched. It writes a new snapshot when the TS schema
 * changed since the last one (a slice that added a Drizzle table), and reports "no schema
 * changes" when it did not (a slice of hand-written SQL only), in which case the previous
 * snapshot is carried forward. Either way `db:generate` keeps diffing against the true schema.
 */
export async function snapshotFromSchema(
  options: SchemaSnapshotOptions,
  previous: Snapshot,
  next: { idx: number; name: string },
  newId: () => string,
): Promise<Snapshot> {
  const scratch = mkdtempSync(join(tmpdir(), 'pm-renumber-'));
  try {
    const copy = join(scratch, 'drizzle');
    cpSync(options.drizzleDir, copy, {
      recursive: true,
      filter: (source) => !source.split(/[\\/]/).includes('drafts'),
    });
    forgetDraftTables(options.drizzleDir, copy, next.idx - 1);
    // drizzle-kit prefixes the folder with "./", so an absolute path breaks it.
    const outFolder = relative(options.apiDir, copy);
    const [command, ...baseArgs] = options.drizzleKit ?? ['pnpm', 'exec', 'drizzle-kit'];
    let output: string;
    try {
      const { stdout, stderr } = await run(
        command,
        [
          ...baseArgs,
          'generate',
          '--dialect',
          'postgresql',
          '--schema',
          options.schemaPath,
          '--out',
          outFolder,
          '--name',
          next.name,
        ],
        { cwd: options.apiDir, timeout: GENERATE_TIMEOUT_MS, maxBuffer: MAX_BUFFER },
      );
      output = `${stdout}\n${stderr}`;
    } catch (error) {
      throw new Error(
        'drizzle-kit generate failed while computing the snapshot (an interactive rename prompt also lands here). ' +
          'Nothing was changed. Run `pnpm --filter @pm/api db:generate` by hand to see why.',
        { cause: error },
      );
    }
    const generated = readdirSync(copy).some((file) => file.endsWith(`_${next.name}.sql`));
    const generatedSnapshot = join(copy, 'meta', snapshotFileName(next.idx));
    if (generated && !existsSync(generatedSnapshot)) {
      throw new Error(`drizzle-kit did not write ${snapshotFileName(next.idx)}`);
    }
    // drizzle-kit exits 0 even when it fails (an interactive rename prompt without a TTY, for
    // one), so the only proof it worked is a file it wrote or its explicit "no changes" line.
    if (!generated && !output.includes(NO_CHANGES)) {
      throw new Error(
        `drizzle-kit generate neither wrote a migration nor reported "${NO_CHANGES}". ` +
          `Nothing was changed. Its output ended: ${output.trim().split('\n').slice(-3).join(' | ')}`,
      );
    }
    const body: Snapshot = generated
      ? (JSON.parse(readFileSync(generatedSnapshot, 'utf8')) as Snapshot)
      : { ...previous };
    // Key order: id and prevId first, as drizzle-kit writes them.
    const { id: _id, prevId: _prevId, ...rest } = body;
    return { id: newId(), prevId: previous.id, ...rest };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
