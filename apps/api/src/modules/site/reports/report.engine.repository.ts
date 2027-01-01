/**
 * What the approval engine and the lock job do to a report by its id. Neither reads it for a
 * company, so no visibility applies here; what a person is told goes through `ReportRepository`.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type pg from 'pg';
import {
  dailySiteReports,
  dsrSections,
  locationNodes,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ReportNotEditableError } from './report.errors.js';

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
  skip = 0,
): Promise<DueReport[]> {
  const result = await pool.query<DueReport>(
    `select tenant_id as "tenantId", project_id as "projectId", id as "reportId",
            owner_org_id as "ownerOrgId"
       from daily_site_reports
      where status in ('submitted', 'countersigned') and lock_due_at <= now()
      order by lock_due_at, id
      limit $1 offset $2`,
    [limit, skip],
  );
  return result.rows;
}

/** Takes the report's row. `false`: there is none. */
export async function lockReportRow(tx: TenantTransaction, reportId: string): Promise<boolean> {
  const rows = await tx
    .select({ id: dailySiteReports.id })
    .from(dailySiteReports)
    .where(eq(dailySiteReports.id, reportId))
    .for('update');
  return rows.length > 0;
}

/** Whose report it is and where it stands, as a decision on it is judged. */
export async function reportAttributes(tx: TenantTransaction, reportId: string) {
  const [row] = await tx
    .select({
      tenantId: dailySiteReports.tenantId,
      projectId: dailySiteReports.projectId,
      ownerOrgId: dailySiteReports.ownerOrgId,
      createdBy: dailySiteReports.createdBy,
      locationPath: locationNodes.path,
    })
    .from(dailySiteReports)
    .leftJoin(locationNodes, eq(locationNodes.id, dailySiteReports.locationId))
    .where(eq(dailySiteReports.id, reportId));
  return row;
}

/** The report opens again, and with it the compiling company's own part of it. */
export async function markReturned(tx: TenantTransaction, reportId: string): Promise<void> {
  const returned = await tx
    .update(dailySiteReports)
    .set({ status: 'returned', lockDueAt: null, updatedAt: sql`now()` })
    .where(
      and(
        eq(dailySiteReports.id, reportId),
        inArray(dailySiteReports.status, ['submitted', 'returned']),
      ),
    )
    .returning({ id: dailySiteReports.id });
  // A locked report never opens again: the decision is refused with it.
  if (returned.length === 0) throw new ReportNotEditableError();
  await tx
    .update(dsrSections)
    .set({ status: 'returned', updatedAt: sql`now()` })
    .where(
      and(
        eq(dsrSections.reportId, reportId),
        dsrSections.isCompilerSection,
        eq(dsrSections.status, 'submitted'),
      ),
    );
}

/** After the lock only the date of the signature is added (design 03 section 3.2). */
export async function markCountersigned(
  tx: TenantTransaction,
  reportId: string,
  at: Date,
): Promise<void> {
  const signed = await tx
    .update(dailySiteReports)
    .set({ status: 'countersigned', countersignedAt: at, updatedAt: sql`now()` })
    .where(and(eq(dailySiteReports.id, reportId), eq(dailySiteReports.status, 'submitted')))
    .returning({ id: dailySiteReports.id });
  if (signed.length > 0) return;
  await tx
    .update(dailySiteReports)
    .set({ countersignedAt: at })
    .where(
      and(
        eq(dailySiteReports.id, reportId),
        eq(dailySiteReports.status, 'locked'),
        isNull(dailySiteReports.countersignedAt),
      ),
    );
}
