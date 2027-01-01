import { and, eq, inArray } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { locationNodes, ncrs, projects } from '../../../platform/database/schema/index.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { seesNcr } from './ncr.access.js';

const TYPE_LABELS = { en: 'Non-conformance report', ar: 'تقرير عدم مطابقة' } as const;

/**
 * The content port of non-conformance reports for notifications: a report is shown to a reader only
 * if their own seat would show it to them now. The title is the place; no words of the report are
 * sent.
 */
export function describeNcrs(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      const rows = await tx
        .select({
          ncr: ncrs,
          locationPath: locationNodes.path,
          place: locationNodes.nameEn,
          placeAr: locationNodes.nameAr,
          projectName: projects.name,
        })
        .from(ncrs)
        .innerJoin(projects, eq(projects.id, ncrs.projectId))
        .leftJoin(locationNodes, eq(locationNodes.id, ncrs.locationNodeId))
        .where(and(eq(ncrs.projectId, projectId), inArray(ncrs.id, [...ids])));
      return rows
        .filter((row) =>
          seesNcr(seat.principal, projectId, { ...row.ncr, locationPath: row.locationPath }),
        )
        .map((row) => {
          const presentation: RecordPresentation = {
            typeLabel: TYPE_LABELS[locale],
            reference: row.ncr.ref,
            projectName: row.projectName,
            title: (locale === 'ar' ? (row.placeAr ?? row.place) : row.place) ?? row.ncr.ref,
            status: row.ncr.status,
            dueDate: null,
            deepLink: `/projects/${projectId}/quality/ncrs/${row.ncr.id}`,
          };
          return [row.ncr.id, presentation] as const;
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
