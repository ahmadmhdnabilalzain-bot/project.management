/**
 * The content port of requirements for notifications: a reader sees one only if their own seat may
 * view the register now. The title is the rule's; no words a person typed are sent.
 */
import { and, eq, inArray } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { authorityRequirements, projects } from '../../../platform/database/schema/index.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { may } from './authority.access.js';

const TYPE_LABELS = { en: 'Authority approval', ar: 'موافقة جهة حكومية' } as const;

export function describeAuthorityRequirements(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      if (!may({ principal: seat.principal, projectId }, 'noc:view')) return [];
      const rows = await tx
        .select({ requirement: authorityRequirements, projectName: projects.name })
        .from(authorityRequirements)
        .innerJoin(projects, eq(projects.id, authorityRequirements.projectId))
        .where(
          and(
            eq(authorityRequirements.projectId, projectId),
            inArray(authorityRequirements.id, [...ids]),
          ),
        );
      return rows.map(({ requirement, projectName }) => {
        const presentation: RecordPresentation = {
          typeLabel: TYPE_LABELS[locale],
          reference: requirement.ref,
          projectName,
          title:
            (locale === 'ar' ? requirement.titleAr : requirement.titleEn) ?? requirement.titleEn,
          status: requirement.decision,
          dueDate: null,
          deepLink: `/projects/${projectId}/authority/${requirement.id}`,
        };
        return [requirement.id, presentation] as const;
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
