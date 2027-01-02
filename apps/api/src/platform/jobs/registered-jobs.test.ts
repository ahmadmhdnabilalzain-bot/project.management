/** Fitness: every recurring job is registered, so none can exist that the worker never runs. */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PRODUCT_MODULES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { productModuleIdOfPath } from '../../modules/registry.check.js';
import type { JobDefinition } from './define-job.js';
import { REGISTERED_JOBS } from './registered-jobs.js';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Periodic work the scheduler does not run, each with the reason. */
const NOT_SCHEDULED: Readonly<Record<string, string>> = {
  'platform/events/retention/retention-purge.ts':
    'runs in the relay, which alone may delete transport rows (ADR-0013 D7)',
  'modules/attachments/sweeper/attachment-sweeper.ts':
    'logs in as pm_attachment_sweeper, which reads every tenant, so it is its own CronJob',
  'modules/attachments/cli/sweep-attachments.ts':
    'the entry point of that CronJob, not work of the worker',
};
/** A file named for periodic work. */
const PERIODIC_FILE = /(sweep|sweeper|purge)[^/]*\.ts$/;

const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((file) => file.split(sep).join('/'))
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'));
const read = (file: string): string => readFileSync(join(SRC, file), 'utf8');
const jobFiles = sources.filter((file) => file.endsWith('.job.ts'));

const isJob = (value: unknown): value is JobDefinition =>
  typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === 'job';

async function jobsOf(file: string): Promise<JobDefinition[]> {
  const exports = (await import(pathToFileURL(join(SRC, file)).href)) as Record<string, unknown>;
  return Object.values(exports).filter(isJob);
}

/** Periodic files that no job file imports and that are not listed with a reason. */
function unscheduled(
  files: readonly string[],
  contents: (file: string) => string,
  jobs: readonly string[],
): string[] {
  const imported = new Set(
    jobs.flatMap((job) =>
      [...contents(job).matchAll(/from\s+'(\.[^']+)\.js'/g)].map((match) =>
        relative(SRC, resolve(SRC, dirname(job), match[1] ?? '')).concat('.ts'),
      ),
    ),
  );
  return files.filter(
    (file) =>
      PERIODIC_FILE.test(file) &&
      !file.endsWith('.job.ts') &&
      !imported.has(file) &&
      !(file in NOT_SCHEDULED),
  );
}

describe('recurring jobs', () => {
  it('registers every job that a *.job.ts file exports', async () => {
    const declared = (await Promise.all(jobFiles.map(jobsOf))).flat();
    expect(declared.length).toBeGreaterThan(0);
    expect(declared.filter((job) => !REGISTERED_JOBS.includes(job)).map((job) => job.name)).toEqual(
      [],
    );
    expect(REGISTERED_JOBS.filter((job) => !declared.includes(job))).toEqual([]);
  });

  // Both list what is due across companies. Claim reminders read the columns granted to the role
  // for them (ids, the scope, a date and a stage), never an amount.
  it('gives the pm_timer login to the jobs that list what is due, and to no other', () => {
    expect(REGISTERED_JOBS.filter((job) => job.usesTimerLogin).map((job) => job.name)).toEqual([
      'workflow.timer-sweep',
      'payment-claims.reminders',
    ]);
  });

  // Both recompute a hash chain. The login reads what each verifies and can change nothing.
  it('gives the pm_auditor login to the verifications of the hash chains alone', () => {
    expect(REGISTERED_JOBS.filter((job) => job.usesAuditLogin).map((job) => job.name)).toEqual([
      'chat.chain-verification',
      'tenancy.audit-chain-verification',
    ]);
  });

  it('declares jobs only in *.job.ts files, where the rule above looks', () => {
    const elsewhere = sources.filter(
      (file) =>
        !file.endsWith('.job.ts') &&
        file !== 'platform/jobs/define-job.ts' &&
        /\bdefineJob\s*\(/.test(read(file)),
    );
    expect(elsewhere).toEqual([]);
  });

  it('keeps each job in the module it names, and a platform job in a core module', async () => {
    for (const file of jobFiles) {
      for (const job of await jobsOf(file)) {
        if (file.startsWith('platform/')) {
          // Platform work must not stop with a module that can be switched off.
          expect(PRODUCT_MODULES[job.module].kind, file).toBe('core');
        } else {
          expect(productModuleIdOfPath(relative(join(SRC, 'modules'), join(SRC, file)))).toBe(
            job.module,
          );
        }
      }
    }
  });

  it('schedules every sweep and purge, or says why not', () => {
    expect(unscheduled(sources, read, jobFiles)).toEqual([]);
    expect(Object.keys(NOT_SCHEDULED).filter((file) => !sources.includes(file))).toEqual([]);
  });

  it('reports a sweep that no job runs', () => {
    const files = ['modules/quality/old-record.sweep.ts'];
    expect(unscheduled(files, () => '', [])).toEqual(files);
  });
});
