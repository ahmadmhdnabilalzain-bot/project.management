import { and, desc, eq, inArray } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { projects } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { mayOnSomeSubmittal } from '../submittals/submittal.resource.js';
import { requirementRevisions, requirementSystems } from './requirement.schema.js';

const TYPE_LABELS = { en: 'Requirements', ar: 'المتطلبات' } as const;

/** Each system with the names of its latest issued revision. */
const readable = (tx: TenantTransaction, projectId: string, ids: readonly string[]) =>
  tx
    .selectDistinctOn([requirementSystems.id], {
      id: requirementSystems.id,
      systemCode: requirementSystems.systemCode,
      nameEn: requirementRevisions.nameEn,
      nameAr: requirementRevisions.nameAr,
      projectName: projects.name,
    })
    .from(requirementSystems)
    .innerJoin(requirementRevisions, eq(requirementRevisions.systemId, requirementSystems.id))
    .innerJoin(projects, eq(projects.id, requirementSystems.projectId))
    .where(
      and(eq(requirementSystems.projectId, projectId), inArray(requirementSystems.id, [...ids])),
    )
    .orderBy(requirementSystems.id, desc(requirementRevisions.revisionNo));

type Readable = Awaited<ReturnType<typeof readable>>[number];

const presentation = (
  row: Readable,
  projectId: string,
  locale: 'en' | 'ar',
): RecordPresentation => ({
  typeLabel: TYPE_LABELS[locale],
  reference: row.systemCode,
  projectName: row.projectName,
  title: locale === 'ar' ? row.nameAr : row.nameEn,
  status: 'issued',
  dueDate: null,
  deepLink: `/projects/${projectId}/document-control/requirements/${row.id}`,
});

/**
 * The content port of requirements: shown only if the reader's own seat would show them now, by row
 * security and the rule their screens are read by.
 */
export function describeRequirements(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      if (!mayOnSomeSubmittal(seat.principal, projectId, 'requirement:view')) return [];
      const rows = await readable(tx, projectId, ids);
      return rows.map((row) => [row.id, presentation(row, projectId, locale)] as const);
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
