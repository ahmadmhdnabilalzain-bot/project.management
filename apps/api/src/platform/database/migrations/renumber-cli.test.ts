import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The CLI's refusals, through the real `scripts/renumber_migrations` wrapper. These cases stop
 * before any file is touched, so they are safe to run against the real checkout.
 */
const WRAPPER = fileURLToPath(
  new URL('../../../../../../scripts/renumber_migrations', import.meta.url),
);
const TIMEOUT_MS = 60_000;

function run(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(WRAPPER, args, { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('scripts/renumber_migrations', () => {
  it(
    'prints the usage and exits 1 without arguments, with a flag first, or with extra arguments',
    () => {
      for (const args of [[], ['--name', 'x'], ['M02-4a', '--name'], ['M02-4a', 'extra']]) {
        const result = run(...args);
        expect(result.status, `args ${JSON.stringify(args)}`).toBe(1);
        expect(result.stderr).toContain('Usage: scripts/renumber_migrations <slice-id>');
      }
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a name that is not a slice id, says nothing was changed, and exits 1',
    () => {
      const result = run('not-a-slice-id');
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('is not a slice id');
      expect(result.stderr).toContain('nothing was changed');
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a slice id that has no draft and no migration, and exits 1',
    () => {
      const result = run('P-NOSUCHDRAFT');
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('no draft drafts/P-NOSUCHDRAFT.sql');
    },
    TIMEOUT_MS,
  );
});
