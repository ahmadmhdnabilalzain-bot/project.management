/**
 * The content port of subcontract variations for notifications and work items: one is shown to a
 * reader only if their own seat and row security would show it to them now.
 */
import { and, eq, inArray } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { projects } from '../../../platform/database/schema/index.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../../auth-session/index.js';
import { contract } from '../../contracts/index.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { allows } from '../variation.decisions.js';
import { subcontractVariation } from './persistence/schema.js';

const TYPE_LABELS = { en: 'Subcontract variation', ar: 'أمر تغيير لعقد من الباطن' } as const;

export function describeSubcontractVariations(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      if (!allows({}, { principal: seat.principal, projectId }, 'variation:view')) return [];
      const rows = await tx
        .select({
          row: subcontractVariation,
          projectName: projects.name,
          contractReference: contract.reference,
        })
        .from(subcontractVariation)
        .innerJoin(projects, eq(projects.id, subcontractVariation.projectId))
        .innerJoin(contract, eq(contract.id, subcontractVariation.contractId))
        .where(
          and(
            eq(subcontractVariation.projectId, projectId),
            inArray(subcontractVariation.id, [...ids]),
          ),
        );
      return rows.map(({ row, projectName, contractReference }) => {
        const title = locale === 'ar' ? (row.titleAr ?? row.titleEn) : (row.titleEn ?? row.titleAr);
        const presentation: RecordPresentation = {
          typeLabel: TYPE_LABELS[locale],
          // A number is unique within its subcontract only, so the subcontract is named with it.
          reference: [row.ref, contractReference].filter(Boolean).join(' · '),
          projectName,
          title: title ?? '',
          status: row.status,
          dueDate: null,
          deepLink: `/projects/${projectId}/contracts/${row.contractId}/subcontract-variations/${row.id}`,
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
