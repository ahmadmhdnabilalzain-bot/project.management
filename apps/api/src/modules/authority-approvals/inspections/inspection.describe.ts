/**
 * The content port of actions for notifications and My Work: a reader sees one only if their own
 * seat may view visits now. The title is the visit's number; no words a person typed are sent.
 */
import { and, eq, inArray } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import {
  authorityInspectionActions,
  authorityInspections,
  projects,
} from '../../../platform/database/schema/index.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { may } from '../register/authority.access.js';

const TYPE_LABELS = { en: 'Authority comment', ar: 'ملاحظة جهة حكومية' } as const;
const TITLES = {
  en: (ref: string) => `Comment on visit ${ref}`,
  ar: (ref: string) => `ملاحظة على الزيارة ${ref}`,
} as const;

export function describeAuthorityActions(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      if (!may({ principal: seat.principal, projectId }, 'authority_inspection:view')) return [];
      const rows = await tx
        .select({
          action: authorityInspectionActions,
          visit: authorityInspections,
          projectName: projects.name,
        })
        .from(authorityInspectionActions)
        .innerJoin(
          authorityInspections,
          eq(authorityInspections.id, authorityInspectionActions.inspectionId),
        )
        .innerJoin(projects, eq(projects.id, authorityInspectionActions.projectId))
        .where(
          and(
            eq(authorityInspectionActions.projectId, projectId),
            inArray(authorityInspectionActions.id, [...ids]),
          ),
        );
      return rows.map(({ action, visit, projectName }) => {
        const presentation: RecordPresentation = {
          typeLabel: TYPE_LABELS[locale],
          reference: visit.ref,
          projectName,
          title: TITLES[locale](visit.ref),
          status: action.status,
          dueDate: action.dueOn,
          deepLink: `/projects/${projectId}/authority-inspections/${visit.id}`,
        };
        return [action.id, presentation] as const;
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
