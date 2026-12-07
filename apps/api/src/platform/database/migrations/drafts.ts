import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Draft migrations: `apps/api/drizzle/drafts/<slice-id>.sql`.
 *
 * A slice writes its migration as a draft. A draft has no number, no journal entry and no
 * snapshot, so two slices never collide. The test harness applies every numbered migration
 * and then every draft in slice-id order, so a branch with a draft is green on its own. At
 * merge the leader runs `scripts/renumber_migrations <slice-id>`, which turns the draft into
 * the next numbered migration. `drafts/` is empty on `main`.
 *
 * Keep SLICE_ID_PATTERN equal to SLICE_ID in `scripts/check_migration_drafts.py`
 * (`scripts/tests/test_check_migration_drafts.py` fails if they differ).
 */
export const SLICE_ID_PATTERN = /^(P-[A-Z0-9]+|M\d{2}-\d+[ab]?)$/;

/** drizzle's marker between statements of one migration file. */
export const STATEMENT_BREAKPOINT = '--> statement-breakpoint';

export interface Draft {
  readonly sliceId: string;
  readonly path: string;
  /** The statements to run, in order, split exactly as drizzle's migrator splits a file. */
  readonly statements: readonly string[];
}

export function isSliceId(value: string): boolean {
  return SLICE_ID_PATTERN.test(value);
}

const TOKEN = /\d+|\D+/g;

/**
 * Orders slice ids so that digits compare as numbers: `M02-4a` before `M02-10`, and
 * `M02-4` before `M02-4a`. Plain string order would put `M02-10` first. Deterministic and
 * locale-independent.
 */
export function compareSliceIds(left: string, right: string): number {
  const a = left.match(TOKEN) ?? [];
  const b = right.match(TOKEN) ?? [];
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const x = a[i];
    const y = b[i];
    if (x === undefined || y === undefined || x === y) continue;
    const bothNumbers = /^\d/.test(x) && /^\d/.test(y);
    if (bothNumbers) return Number(x) - Number(y);
    return x < y ? -1 : 1;
  }
  return a.length - b.length;
}

export function splitStatements(sql: string): string[] {
  return sql.split(STATEMENT_BREAKPOINT);
}

/**
 * Lists the drafts in `draftsDir`, sorted by slice id. A `.sql` file whose name is not a slice
 * id is an error: it would be applied in an order nobody chose. `README.md` is the only other
 * file allowed. A missing directory means no drafts.
 */
export function readDrafts(draftsDir: string): Draft[] {
  let names: string[];
  try {
    names = readdirSync(draftsDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const drafts: Draft[] = [];
  for (const name of names) {
    if (name === 'README.md') continue;
    const sliceId = name.endsWith('.sql') ? name.slice(0, -'.sql'.length) : undefined;
    if (sliceId === undefined || !isSliceId(sliceId)) {
      throw new Error(
        `drafts/${name} is not a draft: a draft is <slice-id>.sql and the slice id must match ${String(SLICE_ID_PATTERN)}`,
      );
    }
    const path = join(draftsDir, name);
    drafts.push({ sliceId, path, statements: splitStatements(readFileSync(path, 'utf8')) });
  }
  return drafts.sort((a, b) => compareSliceIds(a.sliceId, b.sliceId));
}
