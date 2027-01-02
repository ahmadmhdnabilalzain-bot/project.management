import { PTW_TYPES, type PtwStatus, type PtwTypeKey } from '@pm/contracts';
import { and, eq, inArray } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { locationNodes, projects, ptwPermits } from '../../../platform/database/schema/index.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { effectiveStatus } from './domain/lifecycle.js';
import { canSee } from './permit.access.js';

/**
 * The content port of permits for notifications: a permit is shown to a reader only if their own
 * seat would show it to them now. The title is the place; no words of the request are sent.
 */
export function describePermits(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      const rows = await tx
        .select({
          permit: ptwPermits,
          locationPath: locationNodes.path,
          place: locationNodes.nameEn,
          placeAr: locationNodes.nameAr,
          projectName: projects.name,
        })
        .from(ptwPermits)
        .innerJoin(projects, eq(projects.id, ptwPermits.projectId))
        .innerJoin(locationNodes, eq(locationNodes.id, ptwPermits.locationNodeId))
        .where(and(eq(ptwPermits.projectId, projectId), inArray(ptwPermits.id, [...ids])));
      return rows
        .filter((row) =>
          canSee(seat.principal, projectId, { ...row.permit, locationPath: row.locationPath }),
        )
        .map((row) => {
          const type = PTW_TYPES[row.permit.typeKey as PtwTypeKey];
          const presentation: RecordPresentation = {
            typeLabel: locale === 'ar' ? type.nameAr : type.nameEn,
            reference: row.permit.ref,
            projectName: row.projectName,
            title: locale === 'ar' ? (row.placeAr ?? row.place) : row.place,
            // As the reads show it: the sweep may not have written the end down yet.
            status: effectiveStatus(row.permit.status as PtwStatus, row.permit.validTo, new Date()),
            dueDate: null,
            deepLink: `/projects/${projectId}/safety/permits/${row.permit.id}`,
          };
          return [row.permit.id, presentation] as const;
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
