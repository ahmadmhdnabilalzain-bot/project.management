/**
 * The notification's record as a reader sees it: the newest missing day of a company whose report
 * they may read, or nothing at all.
 */
import { desc, eq } from 'drizzle-orm';
import { dsrGaps, projects } from '../../../platform/database/schema/index.js';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { mayOnReport } from './report.access.js';

const LABEL = { en: 'Daily site report', ar: 'التقرير اليومي للموقع' } as const;
const TITLE = {
  en: (day: string) => `No report was sent for ${day}`,
  ar: (day: string) => `لم يُرسل تقرير يوم ${day}`,
} as const;
/** More than the days anybody is still told about. */
const NEWEST = 50;

export function describeReportGaps(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  return async ({ tenantId, userId, organisationId, locale }, refs) => {
    const shown = new Map<string, RecordPresentation>();
    // In turn: each project is read in its own scope.
    for (const projectId of new Set(refs.map((ref) => ref.id))) {
      const seat = await database.withTenant(tenantId, (tx) =>
        seatOf(tx, { tenantId, userId, projectId }),
      );
      if (seat?.principal.orgId !== organisationId) continue;
      await database.withScope(seat.scope, async (tx) => {
        const gaps = await tx
          .select({ owing: dsrGaps.organisationId, day: dsrGaps.reportDate })
          .from(dsrGaps)
          .where(eq(dsrGaps.projectId, projectId))
          .orderBy(desc(dsrGaps.reportDate))
          .limit(NEWEST);
        const newest = gaps.find((gap) =>
          mayOnReport(seat.principal, 'dsr:view', projectId, { ownerOrgId: gap.owing }),
        );
        const [project] = await tx
          .select({ name: projects.name, code: projects.code })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (newest === undefined || project === undefined) return;
        shown.set(projectId, {
          typeLabel: LABEL[locale],
          reference: project.code ?? project.name,
          projectName: project.name,
          title: TITLE[locale](newest.day),
          status: 'missing',
          dueDate: newest.day,
          deepLink: `/projects/${projectId}`,
        });
      });
    }
    return shown;
  };
}
