import { and, eq, inArray, sql } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import {
  dailySiteReports,
  locationNodes,
  projects,
} from '../../../platform/database/schema/index.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { mayOnReport } from './report.access.js';

const TYPE_LABELS = { en: 'Daily report', ar: 'التقرير اليومي' } as const;

/**
 * The content port of daily reports for notifications and My Work: a report is shown to a reader
 * only if their own seat would show it to them now, so a draft only to those who write it.
 */
export function describeReports(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      const { orgId } = seat.principal;
      const rows = await tx
        .select({
          id: dailySiteReports.id,
          ref: dailySiteReports.ref,
          status: dailySiteReports.status,
          reportDate: dailySiteReports.reportDate,
          ownerOrgId: dailySiteReports.ownerOrgId,
          locationPath: locationNodes.path,
          projectName: projects.name,
        })
        .from(dailySiteReports)
        .innerJoin(projects, eq(projects.id, dailySiteReports.projectId))
        .leftJoin(locationNodes, eq(locationNodes.id, dailySiteReports.locationId))
        .where(
          and(
            eq(dailySiteReports.projectId, projectId),
            inArray(dailySiteReports.id, [...ids]),
            sql`(${dailySiteReports.submissionNo} > 0 or ${dailySiteReports.ownerOrgId} = ${orgId})`,
          ),
        );
      return rows
        .filter((row) =>
          mayOnReport(seat.principal, 'dsr:view', projectId, {
            ownerOrgId: row.ownerOrgId,
            ...(row.locationPath === null ? {} : { locationPath: row.locationPath }),
          }),
        )
        .map((row) => {
          const presentation: RecordPresentation = {
            typeLabel: TYPE_LABELS[locale],
            reference: row.ref,
            projectName: row.projectName,
            title: `${TYPE_LABELS[locale]} ${row.reportDate}`,
            status: row.status,
            dueDate: null,
            deepLink: `/projects/${projectId}/site/reports/${row.id}`,
          };
          return [row.id, presentation] as const;
        });
    });

  return async ({ tenantId, userId, organisationId, locale }, refs) => {
    const asked = new Map<string, string[]>();
    for (const { id, projectId } of refs) {
      if (projectId) asked.set(projectId, [...(asked.get(projectId) ?? []), id]);
    }
    const shown = new Map<string, RecordPresentation>();
    if (asked.size === 0) return shown;
    const seats = await database.withTenant(tenantId, async (tx) => {
      const held: { seat: SeatPrincipal; ids: readonly string[] }[] = [];
      for (const [projectId, ids] of asked) {
        const seat = await seatOf(tx, { tenantId, userId, projectId });
        if (seat?.principal.orgId === organisationId) held.push({ seat, ids });
      }
      return held;
    });
    for (const { seat, ids } of seats) {
      for (const [id, answer] of await within(seat, ids, locale)) shown.set(id, answer);
    }
    return shown;
  };
}
