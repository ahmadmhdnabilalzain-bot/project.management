import { INSPECTION_PAGES } from '@pm/contracts';
import { and, eq, inArray } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import {
  inspectionRequests,
  locationNodes,
  projects,
} from '../../../platform/database/schema/index.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { visibilityOf } from './inspection.access.js';

const TYPES = {
  work: { en: 'Work inspection', ar: 'معاينة أعمال' },
  material: { en: 'Material inspection', ar: 'معاينة مواد' },
} as const;

/**
 * The content port of inspections for notifications: a request is shown to a reader only if their
 * own seat would show it to them now. The title is the place; no words of the request are sent.
 */
export function describeInspections(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      const rows = await tx
        .select({
          request: inspectionRequests,
          locationPath: locationNodes.path,
          place: locationNodes.nameEn,
          placeAr: locationNodes.nameAr,
          projectName: projects.name,
        })
        .from(inspectionRequests)
        .innerJoin(projects, eq(projects.id, inspectionRequests.projectId))
        .leftJoin(locationNodes, eq(locationNodes.id, inspectionRequests.locationNodeId))
        .where(
          and(
            eq(inspectionRequests.projectId, projectId),
            inArray(inspectionRequests.id, [...ids]),
          ),
        );
      return rows
        .filter(
          (row) =>
            visibilityOf(seat.principal, projectId, {
              ...row.request,
              locationPath: row.locationPath,
            }) !== 'hidden',
        )
        .map((row) => {
          const presentation: RecordPresentation = {
            typeLabel: TYPES[row.request.kind][locale],
            reference: row.request.ref,
            projectName: row.projectName,
            title: (locale === 'ar' ? (row.placeAr ?? row.place) : row.place) ?? row.request.ref,
            status: row.request.status,
            dueDate: null,
            deepLink: `/projects/${projectId}/quality/${INSPECTION_PAGES[row.request.kind]}/${row.request.id}`,
          };
          return [row.request.id, presentation] as const;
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
