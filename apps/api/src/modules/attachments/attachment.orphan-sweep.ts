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
 *
 * Grant-protected files are invisible to the worker's sweep, which acts for no company. Their keys
 * carry a mark: without a {@link ProtectedFileLookup} such an object is always kept, and the worker
 * gives none. The attachment sweeper's own process removes them ({@link sweepProtectedOrphans}).
 */
import { metrics } from '@opentelemetry/api';
import type { ObjectStorage } from '../../platform/storage/index.js';
import { createCounter, type TypedCounter } from '../../platform/telemetry/metrics/instruments.js';
import { completionLeaseMs } from './attachment.completion-admission.js';
import { failureFields, objectRef } from './attachment.log-fields.js';
import type { AttachmentRecord } from './attachment.model.js';
import type { AttachmentStatus } from './attachment-status.js';
import type { AttachmentRuntime } from './attachment.ports.js';
import { type AttachmentRepository, rowAddress } from './attachment.repository.js';
import {
  type AttachmentLogger,
  isProtectedKey,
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

/** Rows the sweep cannot read: it may only ask about a key. */
export interface ProtectedFileLookup {
  /** The status of the grant-protected file naming the key, if any. */
  statusOfKey(
    scope: { readonly tenantId: string; readonly projectId: string },
    storageKey: string,
  ): Promise<AttachmentStatus | undefined>;
}

interface SweepTools {
  readonly storage: ObjectStorage;
  readonly runtime: AttachmentRuntime;
  readonly logger: AttachmentLogger;
  readonly counter?: TypedCounter<'pm.attachments.orphan_sweep.objects'>;
}

export interface SweepDependencies extends SweepTools {
  readonly protectedFiles?: ProtectedFileLookup;
  readonly repository: AttachmentRepository;
}

export type SweepTenants = Pick<AttachmentRepository, 'tenantExists' | 'holdsAnyTenant'>;

export interface ProtectedSweepDependencies extends SweepTools {
  readonly protectedFiles: ProtectedFileLookup;
  readonly tenants: SweepTenants;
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

/** What one kind of sweep looks at, and how it judges an old object of a known tenant. */
interface SweepKind {
  readonly prefixes: readonly string[];
  readonly known: SweepTenants;
  readonly judgeKey: (scope: KeyScope, key: string) => Promise<Judgement>;
}

interface Sweep extends SweepTools, SweepKind {
  readonly dryRun: boolean;
  readonly cutoff: Date;
  /** One answer per tenant for the whole batch. */
  readonly tenants: Map<string, boolean>;
}

export function sweepOrphanedUploads(
  dependencies: SweepDependencies,
  options: SweepOptions = {},
): Promise<SweepReport> {
  return sweepBatch(dependencies, options, {
    prefixes: PREFIXES,
    known: dependencies.repository,
    judgeKey: (scope, key) => judgeByRow(dependencies, options, scope, key),
  });
}

/**
 * The stored objects of grant-protected files that no row names, or whose row says they were to
 * go: an infected file whose delete failed, a copy that was never recorded. Nothing else is
 * judged, and no row is changed. Pending objects are left to the bucket's lifecycle rule.
 */
export function sweepProtectedOrphans(
  dependencies: ProtectedSweepDependencies,
  options: SweepOptions = {},
): Promise<SweepReport> {
  return sweepBatch(dependencies, options, {
    prefixes: [TENANT_PREFIX],
    known: dependencies.tenants,
    judgeKey: async ({ tenantId, projectId }, key) =>
      isProtectedKey(key) && projectId !== undefined
        ? judgeUnreadable(
            key,
            await dependencies.protectedFiles.statusOfKey({ tenantId, projectId }, key),
          )
        : KEEP,
  });
}

async function sweepBatch(
  dependencies: SweepTools,
  options: SweepOptions,
  kind: SweepKind,
): Promise<SweepReport> {
  const { dryRun = true, minAgeMs = DEFAULT_MIN_AGE_MS, limit = DEFAULT_BATCH } = options;
  if (!(minAgeMs >= MIN_SWEEP_AGE_MS)) {
    throw new RangeError(`minAgeMs must be at least ${String(MIN_SWEEP_AGE_MS)}`);
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH) {
    throw new RangeError(`limit must be between 1 and ${String(MAX_BATCH)}`);
  }
  const cutoff = new Date(dependencies.runtime.now().getTime() - minAgeMs);
  const sweep: Sweep = { ...dependencies, ...kind, dryRun, cutoff, tenants: new Map() };
  const report = {
    examined: 0,
    deleted: 0,
    wouldDelete: 0,
    failed: 0,
    kept: 0,
    unrecognised: 0,
    unknownTenant: 0,
  };
  const { planned, nextCursor } = await judgeBatch(sweep, limit, options.cursor);
  for (const { key, judgement } of planned) {
    const verdict = await act(sweep, key, judgement);
    report.examined += 1;
    report[verdict] += 1;
  }
  return finish(dependencies, report, nextCursor);
}

type KeyScope = NonNullable<ReturnType<typeof scopeOfKey>>;

interface Batch {
  readonly planned: readonly { readonly key: string; readonly judgement: Judgement }[];
  readonly nextCursor: string | undefined;
}

/** Lists up to `limit` objects after the cursor and judges each, changing nothing. */
async function judgeBatch(sweep: Sweep, limit: number, after: string | undefined): Promise<Batch> {
  const planned: Batch['planned'][number][] = [];
  let cursor = after;
  for (const prefix of sweep.prefixes) {
    // A cursor in a later prefix means this one is finished.
    if (cursor !== undefined && !cursor.startsWith(prefix) && cursor > prefix) {
      continue;
    }
    const startAfter = cursor?.startsWith(prefix) === true ? cursor : undefined;
    const room = limit - planned.length;
    if (room === 0) {
      return { planned, nextCursor: cursor };
    }
    const listing = await sweep.storage.list({ prefix, startAfter, limit: room });
    if (listing.truncated && listing.objects.length === 0) {
      throw new OrphanSweepListingError();
    }
    for (const object of listing.objects) {
      planned.push({ key: object.key, judgement: await judge(sweep, object) });
      cursor = object.key;
    }
    if (listing.truncated) {
      return { planned, nextCursor: cursor };
    }
  }
  return { planned, nextCursor: undefined };
}

function finish(
  { logger, counter }: SweepTools,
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

/**
 * What to do with one object. Judging changes nothing: the whole batch is judged before anything
 * is removed, so a lookup that fails leaves every object where it is.
 */
type Judgement =
  | { readonly action: 'kept' | 'unrecognised' | 'unknownTenant' | 'remove' }
  | {
      readonly action: 'closeThenRemove';
      readonly row: AttachmentRecord;
      readonly close: () => Promise<boolean>;
    };

const KEEP: Judgement = { action: 'kept' };
const REMOVE: Judgement = { action: 'remove' };

async function judge(
  sweep: Sweep,
  object: { readonly key: string; readonly lastModified: Date },
): Promise<Judgement> {
  const scope = scopeOfKey(object.key);
  if (scope === undefined) {
    return { action: 'unrecognised' };
  }
  if (!(await isKnownTenant(sweep, scope.tenantId))) {
    return { action: 'unknownTenant' };
  }
  if (object.lastModified > sweep.cutoff) {
    return KEEP;
  }
  // A failure here ends the batch: "no row" must never be guessed.
  return sweep.judgeKey(scope, object.key);
}

async function judgeByRow(
  { repository, runtime, protectedFiles }: SweepDependencies,
  { minAgeMs = DEFAULT_MIN_AGE_MS }: SweepOptions,
  scope: KeyScope,
  key: string,
): Promise<Judgement> {
  const row = await repository.findByStorageKey(scope, key);
  if (row === undefined) {
    if (!isProtectedKey(key)) {
      return REMOVE;
    }
    // Only files of a project carry the mark.
    const { tenantId, projectId } = scope;
    return protectedFiles === undefined || projectId === undefined
      ? KEEP
      : judgeUnreadable(key, await protectedFiles.statusOfKey({ tenantId, projectId }, key));
  }
  if (row.status === 'rejected' || row.status === 'deleted') {
    // A private file that was removed is gone altogether: it holds a person's data.
    if (row.ownerOrgId !== undefined) return REMOVE;
    // A closed row's stored copy is its record; only what was never checked may go.
    return key.includes('/stored/') ? KEEP : REMOVE;
  }
  // Recorded as infected but still stored: the delete at scan time failed.
  if (row.status === 'infected') {
    return REMOVE;
  }
  const cutoff = new Date(runtime.now().getTime() - minAgeMs);
  if (row.status !== 'pending_upload' || row.createdAt > cutoff) {
    return KEEP;
  }
  return { action: 'closeThenRemove', row, close: () => closeAbandoned(repository, runtime, row) };
}

async function act(sweep: Sweep, key: string, judgement: Judgement): Promise<SweepVerdict> {
  if (judgement.action !== 'closeThenRemove') {
    return judgement.action === 'remove' ? remove(sweep, key) : judgement.action;
  }
  const { row } = judgement;
  if (sweep.dryRun) {
    const held = row.completionLeaseUntil != null && row.completionLeaseUntil > sweep.runtime.now();
    return held ? 'kept' : 'wouldDelete';
  }
  return (await judgement.close()) ? remove(sweep, key) : 'kept';
}

/**
 * A key no readable row names. `status` is that of a grant-protected row, which the sweep never
 * changes: the abandoned-upload sweeper closes those. Absent means the object is an orphan.
 */
function judgeUnreadable(key: string, status: AttachmentStatus | undefined): Judgement {
  const closed = status === 'rejected' || status === 'deleted';
  return status === undefined || status === 'infected' || (closed && !key.includes('/stored/'))
    ? REMOVE
    : KEEP;
}

async function isKnownTenant(sweep: Sweep, tenantId: string): Promise<boolean> {
  const known = sweep.tenants.get(tenantId) ?? (await sweep.known.tenantExists(tenantId));
  sweep.tenants.set(tenantId, known);
  if (!known && !(await sweep.known.holdsAnyTenant())) {
    throw new OrphanSweepRefusedError();
  }
  return known;
}

/** Takes the row's completion lease and closes it. False if a completion got there first. */
async function closeAbandoned(
  repository: AttachmentRepository,
  runtime: AttachmentRuntime,
  row: AttachmentRecord,
): Promise<boolean> {
  const now = runtime.now();
  const claimed = await repository.claimCompletion({
    ...rowAddress(row),
    id: row.id,
    expectedRowVersion: row.rowVersion,
    now,
    leaseUntil: new Date(now.getTime() + completionLeaseMs(row.sizeBytes)),
  });
  if (claimed === undefined) {
    return false;
  }
  const closed = await repository.transition(statusChange(claimed, 'deleted', now));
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
