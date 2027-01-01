import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { mayOnReport } from './report.access.js';
import { ReportRepository } from './report.repository.js';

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
  const reports = new ReportRepository();

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      const { orgId } = seat.principal;
      const rows = await reports.visibleAmong(tx, projectId, { orgId }, ids);
      return rows
        .filter(({ report, locationPath, ownSection }) =>
          mayOnReport(seat.principal, 'dsr:view', projectId, {
            ownerOrgId: ownSection ? orgId : report.ownerOrgId,
            ...(locationPath === null ? {} : { locationPath }),
          }),
        )
        .map(({ report, projectName }) => {
          const presentation: RecordPresentation = {
            typeLabel: TYPE_LABELS[locale],
            reference: report.ref,
            projectName,
            title: `${TYPE_LABELS[locale]} ${report.reportDate}`,
            status: report.status,
            dueDate: null,
            deepLink: `/projects/${projectId}/site/reports/${report.id}`,
          };
          return [report.id, presentation] as const;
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
