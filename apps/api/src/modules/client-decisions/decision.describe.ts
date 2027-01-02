import { and, eq, inArray } from 'drizzle-orm';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import { clientDecisions, locationNodes, projects } from '../../platform/database/schema/index.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../platform/notifications/ports.js';
import { seatReader } from '../platform/notifications/seat-reader.js';
import { decisionAccess } from './decision.access.js';
import { onSentPlace, sentPlace } from './decision.sent-place.js';
import { asSentTo } from './decision.sent-version.js';

const TYPE_LABELS = { en: 'Client decision', ar: 'قرار العميل' } as const;

/**
 * The content port of decisions for notifications: a decision is shown to a reader only if their
 * own seat would show it to them now. No description or note is sent.
 */
export function describeDecisions(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      const access = decisionAccess(seat.principal, projectId);
      // Row security already leaves out what the company holds no grant on.
      const rows = await tx
        .select({
          decision: clientDecisions,
          locationPath: locationNodes.path,
          sentLocationPath: sentPlace.path,
          projectName: projects.name,
        })
        .from(clientDecisions)
        .innerJoin(projects, eq(projects.id, clientDecisions.projectId))
        .leftJoin(locationNodes, eq(locationNodes.id, clientDecisions.locationNodeId))
        .leftJoin(sentPlace, onSentPlace)
        .where(
          and(eq(clientDecisions.projectId, projectId), inArray(clientDecisions.id, [...ids])),
        );
      // The reader is shown what has gone to their company, as on the screen, and the right to
      // read is decided on that.
      return rows
        .map(({ decision, locationPath, sentLocationPath, projectName }) => ({
          decision: asSentTo(
            { ...decision, locationPath, sentLocationPath },
            access.organisationId,
          ),
          projectName,
        }))
        .filter((row) => access.mayView(row.decision))
        .map(({ decision, projectName }) => {
          const first = locale === 'ar' ? decision.titleAr : decision.titleEn;
          const presentation: RecordPresentation = {
            typeLabel: TYPE_LABELS[locale],
            reference: decision.ref ?? '',
            projectName,
            title: first ?? decision.titleEn ?? decision.titleAr ?? '',
            status: decision.status,
            dueDate: decision.dueOn,
            // The screen of one decision comes with M17-5b; until then the project opens.
            deepLink: `/projects/${projectId}`,
          };
          return [decision.id, presentation] as const;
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
