/**
 * Scans again the files an outage of the scanner or the storage left waiting (RULINGS §15). The
 * scan itself is the one a confirmation runs, under the same lease on the row, so two runs, or a
 * run and a person asking again, cannot judge one file twice.
 */
import type { EventLogger } from '../../platform/events/observability/ports.js';
import type { AttachmentScanService } from './attachment-scan.service.js';
import {
  AttachmentCompletionBusyError,
  AttachmentConcurrentChangeError,
} from './attachment.errors.js';
import { failureFields } from './attachment.log-fields.js';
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
  readonly scans: Pick<AttachmentScanService, 'scan'>;
  readonly scanner: Pick<VirusScanner, 'health'>;
  readonly runtime: Pick<AttachmentRuntime, 'now'>;
  readonly logger: EventLogger;
}

export interface RescanState {
  readonly signal: AbortSignal;
  /** The id of the last file taken, so one that cannot be judged does not hold up the others. */
  readonly state: {
    read(): Promise<string | undefined>;
    write(value: string | undefined): Promise<void>;
  };
}

const OUTCOMES = ['clean', 'infected', 'refused', 'failed', 'deferred', 'errors'] as const;
type Outcome = (typeof OUTCOMES)[number];

/**
 * One run. It throws, so that the run counts as failed, when the scanner does not answer or its
 * signatures are old; the latter only after the waiting files were scanned.
 */
export async function rescanWaitingFiles(
  dependencies: RescanDependencies,
  { signal, state }: RescanState,
): Promise<Record<Outcome | 'waiting' | 'oldestWaitingSeconds', number>> {
  const { waiting, scanner, runtime, logger } = dependencies;
  const now = runtime.now();
  const files = await waiting.list({ now, idleSince: new Date(now.getTime() - IDLE_MS) });
  const counts = Object.fromEntries(OUTCOMES.map((o) => [o, 0])) as Record<Outcome, number>;
  const summary = () => ({
    ...counts,
    waiting: files.length,
    oldestWaitingSeconds: files.reduce(
      (oldest, file) =>
        Math.max(oldest, Math.round((now.getTime() - file.createdAt.getTime()) / 1_000)),
      0,
    ),
  });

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
  for (const file of inTurn(files, await state.read())) {
    if (signal.aborted || withoutVerdict >= NO_VERDICT_LIMIT) break;
    const outcome = await rescanOne(dependencies, file);
    if (outcome !== undefined) counts[outcome] += 1;
    withoutVerdict = outcome === 'deferred' ? withoutVerdict + 1 : 0;
    await state.write(file.id);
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

async function rescanOne(
  { repository, scans, logger }: RescanDependencies,
  file: WaitingFile,
): Promise<Outcome | undefined> {
  try {
    const record = await repository.findById(file, file.id);
    // Judged or removed since it was listed.
    if (record?.status !== 'quarantined') return undefined;
    return outcomeOf(await scans.scan(record));
  } catch (error) {
    if (
      error instanceof AttachmentCompletionBusyError ||
      error instanceof AttachmentConcurrentChangeError
    ) {
      return undefined;
    }
    // One file that cannot be written (its company may no longer write) must not stop the rest.
    logger.warn(
      { ...failureFields(error), attachmentId: file.id },
      'A waiting file could not be scanned',
    );
    return 'errors';
  }
}

function outcomeOf({ status, refusalReason }: AttachmentRecord): Outcome {
  if (status === 'clean' || status === 'infected') return status;
  if (status === 'scan_failed') return refusalReason == null ? 'failed' : 'refused';
  return 'deferred';
}
