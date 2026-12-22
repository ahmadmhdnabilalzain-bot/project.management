/**
 * Removes upload objects nothing will ever use (ADR-0007): pending objects whose upload was never
 * completed, objects no row refers to, and infected objects that outlived their scan. One call
 * examines one batch.
 *
 * `attachment.orphan-sweep.job.ts` schedules it and keeps the cursor between runs.
 *
 * It judges only files of a tenant this database knows: pointed at another database, or an empty
 * one, "no row" would be true of every file in the store.
 *
 * What keeps it away from a running completion:
 * - a pending object with a row is removed only after the sweep has taken the row's completion
 *   lease, the same one a completion holds, and closed the row;
 * - a copy not yet recorded has no row, so it is protected by its age. The minimum age is far
 *   longer than any lease, and a completion that outlives its lease records nothing.
 *
 * Any new table that stores an object key must be consulted here (`findByStorageKey`); the
 * storage-key test fails until it is.
 */
import { metrics } from '@opentelemetry/api';
import type { ObjectStorage } from '../../platform/storage/index.js';
import { createCounter, type TypedCounter } from '../../platform/telemetry/metrics/instruments.js';
import { completionLeaseMs } from './attachment.completion-admission.js';
import { failureFields, objectRef } from './attachment.log-fields.js';
import type { AttachmentRecord } from './attachment.model.js';
import type { AttachmentRuntime } from './attachment.ports.js';
import type { AttachmentRepository } from './attachment.repository.js';
import {
  type AttachmentLogger,
  PENDING_PREFIX,
  statusChange,
  scopeOfKey,
} from './attachment.storage.js';

const HOUR_MS = 3_600_000;
/** A provider returns at most this many keys for one listing. */
const MAX_BATCH = 1_000;
const DEFAULT_BATCH = 500;
const DEFAULT_MIN_AGE_MS = 24 * HOUR_MS;
/** No caller may go below this: it must outlast the longest completion lease. */
export const MIN_SWEEP_AGE_MS = HOUR_MS;

/** Everything uploads write lives under these, in the order they are swept. */
const TENANT_PREFIX = 't/';
const PREFIXES = [PENDING_PREFIX, TENANT_PREFIX] as const;

export interface SweepOptions {
  /** Defaults to true: nothing changes unless a caller says so. */
  readonly dryRun?: boolean;
  readonly minAgeMs?: number;
  /** Most objects examined in this call. */
  readonly limit?: number;
  /** `nextCursor` of the previous call; absent to start from the beginning. */
  readonly cursor?: string | undefined;
}

export interface SweepDependencies {
  readonly repository: AttachmentRepository;
  readonly storage: ObjectStorage;
  readonly runtime: AttachmentRuntime;
  readonly logger: AttachmentLogger;
  readonly counter?: TypedCounter<'pm.attachments.orphan_sweep.objects'>;
}

export type SweepVerdict =
  'deleted' | 'wouldDelete' | 'failed' | 'kept' | 'unrecognised' | 'unknownTenant';

/** The database holds no tenant while the store holds files: nothing may be judged by it. */
export class OrphanSweepRefusedError extends Error {
  readonly code = 'ORPHAN_SWEEP_NO_TENANT';

  constructor() {
    super(
      'The orphan sweep stopped: this database holds no tenant, so it cannot say which files are ' +
        'unused. Check that DATABASE_URL points at the database of this file store.',
    );
    this.name = 'OrphanSweepRefusedError';
  }
}

/** The store said more keys follow and named none, so there is no place to carry on from. */
export class OrphanSweepListingError extends Error {
  readonly code = 'ORPHAN_SWEEP_EMPTY_LISTING';

  constructor() {
    super(
      'The orphan sweep stopped: the file store returned an empty listing and said it was ' +
        'truncated. Going on would report the pass as complete or repeat the same request.',
    );
    this.name = 'OrphanSweepListingError';
  }
}

export type SweepReport = Readonly<Record<SweepVerdict | 'examined', number>> & {
  /** Absent once the last key has been examined. */
  readonly nextCursor: string | undefined;
};

interface Sweep extends SweepDependencies {
  readonly dryRun: boolean;
  readonly cutoff: Date;
  /** One answer per tenant for the whole batch. */
  readonly tenants: Map<string, boolean>;
}

export async function sweepOrphanedUploads(
  dependencies: SweepDependencies,
  options: SweepOptions = {},
): Promise<SweepReport> {
  const { dryRun = true, minAgeMs = DEFAULT_MIN_AGE_MS, limit = DEFAULT_BATCH } = options;
  if (!(minAgeMs >= MIN_SWEEP_AGE_MS)) {
    throw new RangeError(`minAgeMs must be at least ${String(MIN_SWEEP_AGE_MS)}`);
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH) {
    throw new RangeError(`limit must be between 1 and ${String(MAX_BATCH)}`);
  }
  const cutoff = new Date(dependencies.runtime.now().getTime() - minAgeMs);
  const sweep: Sweep = { ...dependencies, dryRun, cutoff, tenants: new Map() };
  const report = {
    examined: 0,
    deleted: 0,
    wouldDelete: 0,
    failed: 0,
    kept: 0,
    unrecognised: 0,
    unknownTenant: 0,
  };
  let cursor = options.cursor;

  for (const prefix of PREFIXES) {
    // A cursor in a later prefix means this one is finished.
    if (cursor !== undefined && !cursor.startsWith(prefix) && cursor > prefix) {
      continue;
    }
    const startAfter = cursor?.startsWith(prefix) === true ? cursor : undefined;
    const room = limit - report.examined;
    if (room === 0) {
      return finish(dependencies, report, cursor);
    }
    const listing = await dependencies.storage.list({ prefix, startAfter, limit: room });
    if (listing.truncated && listing.objects.length === 0) {
      throw new OrphanSweepListingError();
    }
    for (const object of listing.objects) {
      const verdict = await judge(sweep, object);
      report.examined += 1;
      report[verdict] += 1;
      cursor = object.key;
    }
    if (listing.truncated) {
      return finish(dependencies, report, cursor);
    }
  }
  return finish(dependencies, report, undefined);
}

function finish(
  { logger, counter }: SweepDependencies,
  report: Record<SweepVerdict | 'examined', number>,
  nextCursor: string | undefined,
): SweepReport {
  const objects =
    counter ??
    createCounter(metrics.getMeter('pm.attachments'), 'pm.attachments.orphan_sweep.objects');
  const outcomes = [
    ['deleted', report.deleted],
    ['would_delete', report.wouldDelete],
    ['failed', report.failed],
  ] as const;
  for (const [outcome, count] of outcomes) {
    if (count > 0) {
      objects.add(count, { 'pm.sweep.outcome': outcome });
    }
  }
  logger.info({ ...report }, 'Orphan sweep batch finished');
  return { ...report, nextCursor };
}

async function judge(
  sweep: Sweep,
  object: { readonly key: string; readonly lastModified: Date },
): Promise<SweepVerdict> {
  const scope = scopeOfKey(object.key);
  if (scope === undefined) {
    return 'unrecognised';
  }
  if (!(await isKnownTenant(sweep, scope.tenantId))) {
    return 'unknownTenant';
  }
  if (object.lastModified > sweep.cutoff) {
    return 'kept';
  }
  // A failure here ends the batch: "no row" must never be guessed.
  const row = await sweep.repository.findByStorageKey(scope, object.key);
  if (row === undefined || row.status === 'rejected' || row.status === 'deleted') {
    // A closed row's stored copy is its record; only what was never checked may go.
    const isRecord = row !== undefined && object.key.includes('/stored/');
    return isRecord ? 'kept' : remove(sweep, object.key);
  }
  // Recorded as infected but still stored: the delete at scan time failed.
  if (row.status === 'infected') {
    return remove(sweep, object.key);
  }
  if (row.status !== 'pending_upload' || row.createdAt > sweep.cutoff) {
    return 'kept';
  }
  if (sweep.dryRun) {
    const held = row.completionLeaseUntil != null && row.completionLeaseUntil > sweep.runtime.now();
    return held ? 'kept' : 'wouldDelete';
  }
  return (await closeAbandoned(sweep, row)) ? remove(sweep, object.key) : 'kept';
}

async function isKnownTenant(sweep: Sweep, tenantId: string): Promise<boolean> {
  const known = sweep.tenants.get(tenantId) ?? (await sweep.repository.tenantExists(tenantId));
  sweep.tenants.set(tenantId, known);
  if (!known && !(await sweep.repository.holdsAnyTenant())) {
    throw new OrphanSweepRefusedError();
  }
  return known;
}

/** Takes the row's completion lease and closes it. False if a completion got there first. */
async function closeAbandoned(sweep: Sweep, row: AttachmentRecord): Promise<boolean> {
  const now = sweep.runtime.now();
  const claimed = await sweep.repository.claimCompletion({
    tenantId: row.tenantId,
    projectId: row.projectId,
    id: row.id,
    expectedRowVersion: row.rowVersion,
    now,
    leaseUntil: new Date(now.getTime() + completionLeaseMs(row.sizeBytes)),
  });
  if (claimed === undefined) {
    return false;
  }
  const closed = await sweep.repository.transition(statusChange(claimed, 'deleted', now));
  return closed !== undefined;
}

async function remove(sweep: Sweep, key: string): Promise<SweepVerdict> {
  if (sweep.dryRun) {
    return 'wouldDelete';
  }
  try {
    await sweep.storage.delete(key);
    return 'deleted';
  } catch (error) {
    sweep.logger.warn(
      { ...failureFields(error), objectRef: objectRef(key) },
      'The orphan sweep could not delete an object',
    );
    return 'failed';
  }
}
