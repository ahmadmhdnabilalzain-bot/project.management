/**
 * What is left of exports (ADR-0017 D6): the file of an expired one is deleted, and a job that
 * will never be finished is marked failed. One project and one company at a time, so row security
 * binds every change.
 */
import { DOCUMENT_GENERATION_ERROR_CODES } from '@pm/contracts';
import { and, asc, eq, inArray, isNotNull, lte, or } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { Database } from '../../platform/database/database.js';
import { participants, projects } from '../../platform/database/schema/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { ObjectStorage } from '../../platform/storage/index.js';
import { exportKeyFor } from './export-key.js';
import { EXPORT_CLEANUP_EVERY_MS, EXPORT_STALL_AFTER_MS } from './export.limits.js';
import { documentExportJobs } from './export.schema.js';

export interface ExportCleanupDependencies {
  readonly database: Pick<Database, 'withTenant' | 'withScope'>;
  readonly storage: Pick<ObjectStorage, 'delete'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export interface ExportCleanupCounts {
  readonly deleted: number;
  readonly stalled: number;
}

const BATCH = 200;

/**
 * A job too old to be finished, that no worker holds now. A worker may have stored its file and
 * never recorded it, so the file goes by the name it would have had.
 */
async function failStalled(
  deps: ExportCleanupDependencies,
  scope: RequestScope,
  now: Date,
): Promise<number> {
  const jobs = documentExportJobs;
  const unfinished = and(
    or(eq(jobs.status, 'queued'), and(eq(jobs.status, 'running'), lte(jobs.leaseUntil, now))),
    lte(jobs.createdAt, new Date(now.getTime() - EXPORT_STALL_AFTER_MS)),
  );
  const stale = await deps.database.withScope(scope, (tx) =>
    tx
      .select({ id: jobs.id, tenantId: jobs.tenantId, projectId: jobs.projectId })
      .from(jobs)
      .where(unfinished)
      .limit(BATCH),
  );
  for (const job of stale) await deps.storage.delete(exportKeyFor(job));
  if (stale.length === 0) return 0;
  return deps.database.withScope(scope, async (tx) => {
    const failed = await tx
      .update(jobs)
      .set({
        status: 'failed',
        failureCode: DOCUMENT_GENERATION_ERROR_CODES.docgenStalled,
        leaseToken: null,
        leaseUntil: null,
      })
      .where(
        and(
          inArray(
            jobs.id,
            stale.map(({ id }) => id),
          ),
          unfinished,
        ),
      )
      .returning({ id: jobs.id });
    for (const { id } of failed) {
      await deps.audit.record(tx, {
        actorType: 'system',
        actorId: null,
        action: 'export.stalled',
        recordType: 'document_export',
        recordId: id,
        after: {},
      });
    }
    return failed.length;
  });
}

/** The file goes first: a row that still names a deleted file is cleaned again, never lost. */
async function deleteExpired(
  deps: ExportCleanupDependencies,
  scope: RequestScope,
  now: Date,
  signal: AbortSignal,
): Promise<number> {
  const jobs = documentExportJobs;
  const expired = await deps.database.withScope(scope, (tx) =>
    tx
      .select({ id: jobs.id, objectKey: jobs.objectKey })
      .from(jobs)
      .where(and(isNotNull(jobs.objectKey), lte(jobs.expiresAt, now)))
      .limit(BATCH),
  );
  let deleted = 0;
  for (const { id, objectKey } of expired) {
    if (signal.aborted || objectKey === null) break;
    await deps.storage.delete(objectKey);
    await deps.database.withScope(scope, async (tx) => {
      await tx.update(jobs).set({ objectKey: null }).where(eq(jobs.id, id));
      await deps.audit.record(tx, {
        actorType: 'system',
        actorId: null,
        action: 'export.expired',
        recordType: 'document_export',
        recordId: id,
        after: {},
      });
    });
    deleted += 1;
  }
  return deleted;
}

/** Each run begins one further on, so a run cut off at its time limit starves none. */
function fromTurn<T>(items: readonly T[], now: Date): T[] {
  const turn = Math.floor(now.getTime() / EXPORT_CLEANUP_EVERY_MS);
  const start = items.length === 0 ? 0 : turn % items.length;
  return [...items.slice(start), ...items.slice(0, start)];
}

export async function cleanUpExports(
  deps: ExportCleanupDependencies,
  tenantId: string,
  signal: AbortSignal,
): Promise<ExportCleanupCounts> {
  const now = deps.clock.now();
  const found = await deps.database.withTenant(tenantId, (tx) =>
    tx.select({ id: projects.id }).from(projects).orderBy(asc(projects.id)),
  );
  let deleted = 0;
  let stalled = 0;
  for (const { id: projectId } of fromTurn(found, now)) {
    const companies = await deps.database.withScope({ tenantId, projectId }, (tx) =>
      // A removed company's files are cleaned too: its rows stay, marked deleted.
      tx
        .selectDistinct({ id: participants.organisationId })
        .from(participants)
        .where(eq(participants.projectId, projectId))
        .orderBy(asc(participants.organisationId)),
    );
    for (const { id: partyOrgId } of fromTurn(companies, now)) {
      if (signal.aborted) return { deleted, stalled };
      const scope = { tenantId, projectId, partyOrgId };
      stalled += await failStalled(deps, scope, now);
      deleted += await deleteExpired(deps, scope, now, signal);
    }
  }
  return { deleted, stalled };
}
