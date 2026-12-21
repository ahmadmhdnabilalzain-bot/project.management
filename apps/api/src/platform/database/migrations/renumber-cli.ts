import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { isGitTreeClean } from './git-tree.js';
import { RenumberRefusal, renumberDraft } from './renumber.js';
import { snapshotFromSchema } from './schema-snapshot.js';

/**
 * `scripts/renumber_migrations <slice-id> [--name <snake_case_name>]`
 *
 * Turns `apps/api/drizzle/drafts/<slice-id>.sql` into the next numbered migration (file,
 * snapshot and journal entry) and prints what it changed. Exit code 0: done, or already done.
 * 1: refused (bad input, dirty tree, inconsistent folder), nothing changed. 2: failed.
 */
const EXIT_OK = 0;
const EXIT_REFUSED = 1;
const EXIT_FAILED = 2;
const FIRST_ARG = 2;

const API_DIR = fileURLToPath(new URL('../../../../', import.meta.url));
const DRIZZLE_DIR = fileURLToPath(new URL('../../../../drizzle', import.meta.url));
const SCHEMA_PATH = './src/platform/database/schema/index.ts';

const USAGE = 'Usage: scripts/renumber_migrations <slice-id> [--name <snake_case_name>]\n';

function write(line: string): void {
  process.stdout.write(`${line}\n`);
}

function parseArgs(args: readonly string[]): { sliceId: string; name?: string } | undefined {
  const [sliceId, flag, name, ...extra] = args;
  if (sliceId === undefined || sliceId.startsWith('-') || extra.length > 0) return undefined;
  if (flag === undefined) return { sliceId };
  if (flag !== '--name' || name === undefined) return undefined;
  return { sliceId, name };
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(FIRST_ARG));
  if (args === undefined) {
    process.stderr.write(USAGE);
    return EXIT_REFUSED;
  }
  try {
    const result = await renumberDraft(
      {
        drizzleDir: DRIZZLE_DIR,
        isTreeClean: () => isGitTreeClean(API_DIR),
        snapshotFor: (previous, next) =>
          snapshotFromSchema(
            { apiDir: API_DIR, drizzleDir: DRIZZLE_DIR, schemaPath: SCHEMA_PATH },
            previous,
            next,
            randomUUID,
          ),
      },
      args.sliceId,
      args.name,
    );
    if (result.status === 'already-renumbered') {
      write(`nothing to do: ${args.sliceId} is already ${result.tag}`);
    } else {
      write(`renumbered ${args.sliceId} as ${result.tag}:`);
      for (const line of result.changes) write(`  ${line}`);
      write('next: run the journal test, then commit "chore: renumber migration".');
    }
    return EXIT_OK;
  } catch (error) {
    if (error instanceof RenumberRefusal) {
      process.stderr.write(`refused: ${error.message}\nnothing was changed.\n`);
      return EXIT_REFUSED;
    }
    process.stderr.write(
      `failed: ${error instanceof Error ? error.message : String(error)}\n` +
        (error instanceof Error && error.cause instanceof Error
          ? `cause: ${error.cause.message}\n`
          : ''),
    );
    return EXIT_FAILED;
  }
}

process.exitCode = await main();
