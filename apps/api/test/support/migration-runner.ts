import { execFile } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RUNNER = fileURLToPath(new URL('../../../../infra/render/migrate.mjs', import.meta.url));
const DRIZZLE_DIR = fileURLToPath(new URL('../../drizzle', import.meta.url));
// Under the package's node_modules so the copied runner resolves drizzle-orm and pg as it does
// in the image, where it sits next to them.
const WORK_ROOT = fileURLToPath(new URL('../../node_modules/.migrate-runner', import.meta.url));

export interface RunnerResult {
  readonly exitCode: number;
  /** stdout and stderr together. */
  readonly output: string;
  /** The JSON log lines, parsed. */
  readonly lines: Record<string, unknown>[];
}

export interface Runner {
  /** `preload` is module source imported before the runner, to force a failure it cannot reach. */
  run(databaseUrl: string, preload?: string, env?: NodeJS.ProcessEnv): Promise<RunnerResult>;
  remove(): void;
}

/**
 * The real infra/render/migrate.mjs laid out as in the API image (`./migrate.mjs` next to
 * `./drizzle`). `migrations` replaces the real folder with the given SQL files, by tag order.
 */
export function prepareRunner(migrations?: readonly string[]): Runner {
  mkdirSync(WORK_ROOT, { recursive: true });
  const directory = mkdtempSync(join(WORK_ROOT, 'run-'));
  cpSync(RUNNER, join(directory, 'migrate.mjs'));
  const drizzleDir = join(directory, 'drizzle');
  if (migrations === undefined) {
    cpSync(DRIZZLE_DIR, drizzleDir, { recursive: true });
  } else {
    mkdirSync(join(drizzleDir, 'meta'), { recursive: true });
    const entries = migrations.map((sql, idx) => {
      const tag = `${String(idx).padStart(4, '0')}_probe`;
      writeFileSync(join(drizzleDir, `${tag}.sql`), sql);
      return { idx, version: '7', when: idx + 1, tag, breakpoints: true };
    });
    writeFileSync(
      join(drizzleDir, 'meta', '_journal.json'),
      JSON.stringify({ version: '7', dialect: 'postgresql', entries }),
    );
  }
  return {
    run: (databaseUrl, preload, env = {}) =>
      new Promise((resolve) => {
        const nodeArgs: string[] = [];
        if (preload !== undefined) {
          writeFileSync(join(directory, 'preload.mjs'), preload);
          nodeArgs.push('--import', './preload.mjs');
        }
        execFile(
          process.execPath,
          [...nodeArgs, 'migrate.mjs'],
          {
            cwd: directory,
            env: { ...env, PATH: process.env['PATH'], DATABASE_MIGRATION_URL: databaseUrl },
          },
          (error, stdout, stderr) => {
            const lines = stdout
              .split('\n')
              .filter((line) => line.startsWith('{'))
              .map((line) => JSON.parse(line) as Record<string, unknown>);
            const exitCode = error === null ? 0 : typeof error.code === 'number' ? error.code : -1;
            resolve({ exitCode, output: `${stdout}${stderr}`, lines });
          },
        );
      }),
    remove: () => {
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
