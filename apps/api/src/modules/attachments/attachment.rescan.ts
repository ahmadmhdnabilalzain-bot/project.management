/**
 * Scans again the files an outage of the scanner or the storage left waiting, and those whose scan
 * was cut off midway, and removes again the objects of refused files that stayed (RULINGS §15). The
 * scan itself is the one a confirmation runs, under the same lease on the row, so two runs, or a
 * run and a person asking again, cannot judge one file twice.
 */
import { z } from 'zod';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import type { AttachmentScanService } from './attachment-scan.service.js';
import {
  AttachmentCompletionBusyError,
  AttachmentConcurrentChangeError,
} from './attachment.errors.js';
import type { AttachmentRecord } from './attachment.model.js';
import type { AttachmentRuntime } from './attachment.ports.js';
import type { AttachmentRepository } from './attachment.repository.js';
import type { WaitingFile, WaitingFiles } from './attachment.waiting.js';
import { ScanFailedError, type VirusScanner } from './scan/virus-scanner.js';

/** Files taken in one run. A large one can take minutes; the run also stops at its time limit. */
export const RESCAN_BATCH = 20;
/** This many files in a row without a verdict say that waiting is better than going on. */
const NO_VERDICT_LIMIT = 3;
/** A file is left to its own confirmation this long. */
const IDLE_MS = 60_000;
/** Between two tries of a scan that failed, so that a restarting scanner spends one attempt. */
export const RETRY_IDLE_MS = 600_000;
/** A file that cannot be written is named in a warning this often, not every run. */
const WARN_EVERY_MS = 24 * 3_600_000;
/** ClamAV publishes signatures at least daily; older ones than this mean updates have stopped. */
export const SIGNATURE_MAX_AGE_MS = 3 * 24 * 3_600_000;

export class ScannerDownError extends Error {
  constructor(options: { readonly cause: unknown }) {
    super('The virus scanner does not answer.', options);
    this.name = 'ScannerDownError';
  }
}

export class ScannerSignaturesOldError extends Error {
  constructor() {
    super('The virus scanner has old signatures.');
    this.name = 'ScannerSignaturesOldError';
  }
}

export interface RescanDependencies {
  readonly waiting: Pick<WaitingFiles, 'list'>;
  readonly repository: Pick<AttachmentRepository, 'findById'>;
  readonly scans: Pick<AttachmentScanService, 'scan' | 'removeRefusedObject'>;
  readonly scanner: Pick<VirusScanner, 'health'>;
  readonly runtime: Pick<AttachmentRuntime, 'now'>;
  readonly maxAttempts: number;
  readonly logger: EventLogger;
}

export interface RescanState {
  readonly signal: AbortSignal;
  /** Where the last run got to, and when it last warned. Losing it is harmless. */
  readonly state: {
    read(): Promise<string | undefined>;
    write(value: string | undefined): Promise<void>;
  };
}

const OUTCOMES = [
  'clean',
  'infected',
  'refused',
  'failed',
  'deferred',
  'removed',
  'errors',
] as const;
type Outcome = (typeof OUTCOMES)[number];
type Summary = Record<Outcome | 'waiting' | 'oldestWaitingSeconds', number>;

/** The place of each list and the time of the last warning about files that cannot be written. */
const memorySchema = z.object({
  scan: z.string().optional(),
  remove: z.string().optional(),
  warnedAt: z.number().optional(),
});
type Memory = z.infer<typeof memorySchema>;

function memoryOf(value: string | undefined): Memory {
  if (value === undefined) return {};
  try {
    return memorySchema.safeParse(JSON.parse(value)).data ?? {};
  } catch (error) {
    if (error instanceof SyntaxError) return {};
    throw error;
  }
}

/**
 * One run. It throws, so that the run counts as failed, when the scanner does not answer or its
 * signatures are old; the latter only after the waiting files were scanned. Objects are removed
 * whether or not the scanner answers.
 */
export async function rescanWaitingFiles(
  dependencies: RescanDependencies,
  context: RescanState,
): Promise<Summary> {
  const { waiting, scanner, runtime, logger, maxAttempts } = dependencies;
  const { signal, state } = context;
  const now = runtime.now();
  const found = await waiting.list({
    now,
    maxAttempts,
    idleSince: new Date(now.getTime() - IDLE_MS),
    retryIdleSince: new Date(now.getTime() - RETRY_IDLE_MS),
  });
  const files = found.filter((file) => file.work === 'scan');
  const memory = memoryOf(await state.read());
  const counts = Object.fromEntries(OUTCOMES.map((o) => [o, 0])) as Record<Outcome, number>;
  const unwritable: string[] = [];
  const remember = () => state.write(JSON.stringify(memory));
  const summary = (): Summary => ({
    ...counts,
    waiting: files.length,
    oldestWaitingSeconds: files.reduce(
      (oldest, file) =>
        Math.max(oldest, Math.round((now.getTime() - file.createdAt.getTime()) / 1_000)),
      0,
    ),
  });

  for (const file of inTurn(
    found.filter((f) => f.work === 'remove'),
    memory.remove,
  )) {
    if (signal.aborted) break;
    const outcome = await removeOne(dependencies, file);
    if (outcome !== undefined) counts[outcome] += 1;
    if (outcome === 'errors') unwritable.push(file.id);
    memory.remove = file.id;
    await remember();
  }

  let signaturesAt: Date | null;
  try {
    ({ signaturesAt } = await scanner.health());
  } catch (error) {
    if (!(error instanceof ScanFailedError)) throw error;
    logger.warn(
      { ...summary(), reason: error.reason },
      'The virus scanner does not answer: uploads wait as "being checked"',
    );
    throw new ScannerDownError({ cause: error });
  }

  let withoutVerdict = 0;
  for (const file of inTurn(files, memory.scan)) {
    if (signal.aborted || withoutVerdict >= NO_VERDICT_LIMIT) break;
    const outcome = await rescanOne(dependencies, file);
    if (outcome !== undefined) counts[outcome] += 1;
    if (outcome === 'errors') unwritable.push(file.id);
    withoutVerdict = outcome === 'deferred' ? withoutVerdict + 1 : 0;
    memory.scan = file.id;
    await remember();
  }

  if (unwritable.length > 0 && now.getTime() - (memory.warnedAt ?? 0) >= WARN_EVERY_MS) {
    logger.warn(
      { files: unwritable.length, attachmentIds: unwritable.slice(0, 10) },
      'Waiting files cannot be written; their company may no longer write. Warned once a day',
    );
    memory.warnedAt = now.getTime();
    await remember();
  }

  if (signaturesAt !== null && now.getTime() - signaturesAt.getTime() > SIGNATURE_MAX_AGE_MS) {
    logger.warn(
      { ...summary(), signaturesAt: signaturesAt.toISOString() },
      'The virus scanner has old signatures: check its updates',
    );
    throw new ScannerSignaturesOldError();
  }
  return summary();
}

/** At most a batch, starting behind the last one taken and going round. */
function inTurn(files: readonly WaitingFile[], last: string | undefined): WaitingFile[] {
  const sorted = [...files].sort((a, b) => a.id.localeCompare(b.id));
  const behind = last === undefined ? 0 : sorted.findIndex((file) => file.id > last);
  const start = behind < 0 ? 0 : behind;
  return [...sorted.slice(start), ...sorted.slice(0, start)].slice(0, RESCAN_BATCH);
}

/** `undefined` when there was nothing left to do, or another run has the file. */
async function onFile(
  { repository }: RescanDependencies,
  file: WaitingFile,
  work: (record: AttachmentRecord) => Promise<Outcome | undefined>,
): Promise<Outcome | undefined> {
  try {
    const record = await repository.findById(file, file.id);
    return record === undefined ? undefined : await work(record);
  } catch (error) {
    if (
      error instanceof AttachmentCompletionBusyError ||
      error instanceof AttachmentConcurrentChangeError
    ) {
      return undefined;
    }
    // One file that cannot be written (its company may no longer write) must not stop the rest.
    // Its name goes into the daily warning; the run's line counts it every time.
    return 'errors';
  }
}

const rescanOne = (dependencies: RescanDependencies, file: WaitingFile) =>
  onFile(dependencies, file, async (record) => {
    const again = record.status === 'scan_failed' && record.refusalReason == null;
    // Judged or removed since it was listed.
    if (record.status !== 'quarantined' && !again) return undefined;
    return outcomeOf(await dependencies.scans.scan(record));
  });

const removeOne = (dependencies: RescanDependencies, file: WaitingFile) =>
  onFile(dependencies, file, async (record) => {
    const refused = record.status === 'infected' || record.refusalReason != null;
    if (!refused || record.status === 'deleted' || record.objectRemovedAt != null) return undefined;
    return (await dependencies.scans.removeRefusedObject(record)) ? 'removed' : 'errors';
  });

function outcomeOf({ status, refusalReason }: AttachmentRecord): Outcome {
  if (status === 'clean' || status === 'infected') return status;
  if (status === 'scan_failed') return refusalReason == null ? 'failed' : 'refused';
  return 'deferred';
}
