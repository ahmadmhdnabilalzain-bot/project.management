/** The orphan sweep as a recurring job (RULINGS §15); the work is `attachment.orphan-sweep.ts`. */
import { z } from 'zod';
import { defineJob, type JobResources, type JobRun } from '../../platform/jobs/define-job.js';
import type { ObjectStorage } from '../../platform/storage/index.js';
import { sweepOrphanedUploads } from './attachment.orphan-sweep.js';
import { type AttachmentRepository, DrizzleAttachmentRepository } from './attachment.repository.js';
import type { AttachmentRuntime } from './attachment.ports.js';
import { SystemAttachmentRuntime } from './attachment.runtime.js';
import type { AttachmentLogger } from './attachment.storage.js';

/** Small enough to end within the drain limit when the process is asked to stop. */
export const SWEEP_BATCH = 200;
const COUNTS = [
  'examined',
  'deleted',
  'wouldDelete',
  'failed',
  'kept',
  'unrecognised',
  'unknownTenant',
] as const;
type Count = (typeof COUNTS)[number];
const countShape = Object.fromEntries(
  COUNTS.map((count) => [count, z.number().int().nonnegative()]),
) as Record<Count, z.ZodNumber>;
const noCounts = (): Record<Count, number> =>
  Object.fromEntries(COUNTS.map((count) => [count, 0])) as Record<Count, number>;

export const attachmentOrphanSweepJob = defineJob({
  name: 'attachments.orphan-sweep',
  module: 'attachments',
  everyMs: 3_600_000,
  timeLimitMs: 600_000,
  create: (resources) => {
    if (resources.orphanSweep === 'off') {
      return { unavailable: 'ATTACHMENT_ORPHAN_SWEEP is off' };
    }
    return resources.storage === null
      ? { unavailable: 'no object storage is configured' }
      : {
          run: orphanSweepRun(
            {
              repository: new DrizzleAttachmentRepository(resources.database),
              storage: resources.storage,
              runtime: new SystemAttachmentRuntime(),
              logger: resources.logger,
            },
            resources.orphanSweep,
          ),
        };
  },
});

/** The place and the totals of an unfinished pass. Totals of one run would hide the rest of it. */
const passSchema = z.object({
  mode: z.enum(['delete', 'dry-run']),
  cursor: z.string(),
  totals: z.object(countShape),
});

type Pass = z.infer<typeof passSchema>;

/** A pass of the other mode, or an unreadable one, is dropped: this one starts at the first key. */
function savedPass(value: string | undefined, mode: Pass['mode']): Pass | undefined {
  if (value === undefined) {
    return undefined;
  }
  try {
    const pass = passSchema.safeParse(JSON.parse(value));
    return pass.success && pass.data.mode === mode ? pass.data : undefined;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}

export interface OrphanSweepRunDependencies {
  readonly repository: AttachmentRepository;
  readonly storage: ObjectStorage;
  readonly runtime: AttachmentRuntime;
  readonly logger: JobResources['logger'];
}

/**
 * Sweeps batch after batch until the last key, or until asked to stop. The counts it returns are
 * those of the whole pass so far, however many runs it took.
 */
export function orphanSweepRun(
  { repository, storage, runtime, logger }: OrphanSweepRunDependencies,
  mode: Pass['mode'],
): JobRun {
  const dryRun = mode === 'dry-run';
  // The run has its own log line, so a batch's line is left out.
  const batchLogger: AttachmentLogger = {
    info: () => undefined,
    warn: (fields: unknown, message?: string) => {
      logger.warn({ ...(fields as Record<string, unknown>) }, message ?? '');
    },
  };
  return async ({ signal, state }) => {
    const saved = savedPass(await state.read(), mode);
    const totals = { ...(saved?.totals ?? noCounts()) };
    let cursor = saved?.cursor;
    do {
      const report = await sweepOrphanedUploads(
        { repository, storage, runtime, logger: batchLogger },
        { dryRun, cursor, limit: SWEEP_BATCH },
      );
      for (const count of COUNTS) {
        totals[count] += report[count];
      }
      cursor = report.nextCursor;
      await state.write(
        cursor === undefined ? undefined : JSON.stringify({ mode, cursor, totals }),
      );
    } while (cursor !== undefined && !signal.aborted);
    return { ...totals, complete: cursor === undefined ? 1 : 0, dryRun: dryRun ? 1 : 0 };
  };
}
