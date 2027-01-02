import { and, eq, inArray } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { itp, projects } from '../../../platform/database/schema/index.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { seesItp } from './itp.access.js';

const TYPE_LABELS = { en: 'Inspection and test plan', ar: 'خطة الفحص والاختبار' } as const;

/**
 * The content port of inspection and test plans for notifications: a plan is shown to a reader only
 * if their own seat would show it to them now.
 */
export function describeItps(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      const rows = await tx
        .select({ plan: itp, projectName: projects.name })
        .from(itp)
        .innerJoin(projects, eq(projects.id, itp.projectId))
        .where(and(eq(itp.projectId, projectId), inArray(itp.id, [...ids])));
      return rows
        .filter((row) => seesItp(seat.principal, projectId, row.plan))
        .map((row) => {
          const presentation: RecordPresentation = {
            typeLabel: TYPE_LABELS[locale],
            reference: row.plan.ref,
            projectName: row.projectName,
            title: row.plan.title,
            status: row.plan.status,
            dueDate: null,
            deepLink: `/projects/${projectId}/quality/itps/${row.plan.id}`,
          };
          return [row.plan.id, presentation] as const;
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
