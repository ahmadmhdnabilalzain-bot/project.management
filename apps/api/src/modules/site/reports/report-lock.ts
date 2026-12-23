import { inArray } from 'drizzle-orm';
import type pg from 'pg';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import { attachments } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DSR_RECORD_TYPE } from './report.chain.js';
import { reportHash } from './report.hash.js';
import type { ReportFamily, ReportRepository } from './report.repository.js';

export interface DueReport {
  readonly tenantId: string;
  readonly projectId: string;
  readonly reportId: string;
  readonly ownerOrgId: string;
}

/** The reports whose time is up, listed with the `pm_timer` login, which sees nothing else. */
export async function dueReports(
  pool: Pick<pg.Pool, 'query'>,
  limit: number,
): Promise<DueReport[]> {
  const result = await pool.query<DueReport>(
    `select tenant_id as "tenantId", project_id as "projectId", id as "reportId",
            owner_org_id as "ownerOrgId"
       from daily_site_reports
      where status in ('submitted', 'countersigned') and lock_due_at <= now()
      order by lock_due_at, id
      limit $1`,
    [limit],
  );
  return result.rows;
}

/** The hash of a stored report, as the lock computes it: for the lock and for whoever checks it. */
export async function storedReportHash(
  tx: TenantTransaction,
  family: ReportFamily,
): Promise<string> {
  const ids = family.evidence.map((item) => item.attachmentId);
  const files =
    ids.length === 0
      ? []
      : await tx
          .select({
            id: attachments.id,
            name: attachments.originalFilename,
            sizeBytes: attachments.sizeBytes,
            addedAt: attachments.createdAt,
          })
          .from(attachments)
          .where(inArray(attachments.id, ids));
  return reportHash(family, new Map(files.map(({ id, ...file }) => [id, file])));
}

export interface LockDependencies {
  readonly database: Pick<Database, 'withScope'>;
  readonly reports: ReportRepository;
  readonly audit: Pick<AuditWriter, 'record'>;
}

/**
 * Locks one report in the scope of the company that compiles it: the hash, the status and the audit
 * event commit together. `false`: it was not due any more, so nothing happened.
 */
export function lockReport(
  { database, reports, audit }: LockDependencies,
  { tenantId, projectId, reportId, ownerOrgId }: DueReport,
  now: Date,
): Promise<boolean> {
  const scope = { tenantId, projectId, partyOrgId: ownerOrgId };
  return database.withScope(scope, async (tx) => {
    const visibility = { orgId: ownerOrgId };
    const found = await reports.find(tx, projectId, visibility, reportId, { lock: true });
    if (found === undefined) return false;
    const { status, lockDueAt } = found.report;
    const due = lockDueAt !== null && lockDueAt <= now;
    if ((status !== 'submitted' && status !== 'countersigned') || !due) return false;
    const family = await reports.family(tx, found);
    const lockedHash = await storedReportHash(tx, family);
    await reports.updateReport(tx, reportId, { status: 'locked', lockedAt: now, lockedHash });
    await audit.record(tx, {
      actorType: 'system',
      actorId: null,
      action: 'daily_report.lock',
      recordType: DSR_RECORD_TYPE,
      recordId: reportId,
      after: { lockedHash },
    });
    return true;
  });
}
