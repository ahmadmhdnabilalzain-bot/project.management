import { and, eq, inArray } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { locationNodes, projects, rfis } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { rfiAccess } from './rfi.access.js';

const TYPE_LABELS = { en: 'Request for information', ar: 'طلب معلومات' } as const;

const readable = (tx: TenantTransaction, projectId: string, ids: readonly string[]) =>
  tx
    .select({
      id: rfis.id,
      reference: rfis.ref,
      subject: rfis.subject,
      state: rfis.state,
      dueOn: rfis.dueOn,
      ownerOrgId: rfis.ownerOrgId,
      addressedOrgId: rfis.addressedOrgId,
      createdBy: rfis.createdBy,
      disciplineCode: rfis.disciplineCode,
      locationPath: locationNodes.path,
      projectName: projects.name,
    })
    .from(rfis)
    .innerJoin(projects, eq(projects.id, rfis.projectId))
    .leftJoin(locationNodes, eq(locationNodes.id, rfis.locationNodeId))
    .where(and(eq(rfis.projectId, projectId), inArray(rfis.id, [...ids])));

type Readable = Awaited<ReturnType<typeof readable>>[number];

const presentation = (
  row: Readable,
  projectId: string,
  locale: 'en' | 'ar',
): RecordPresentation => ({
  typeLabel: TYPE_LABELS[locale],
  // The subject is typed in one language; a draft has no number yet.
  reference: row.reference ?? row.subject,
  projectName: row.projectName,
  title: row.subject,
  status: row.state,
  dueDate: row.state === 'open' ? row.dueOn : null,
  deepLink: `/projects/${projectId}/document-control/rfis/${row.id}`,
});

/**
 * The content port of requests for information: shown only if the reader's own seat would show it
 * to them now, by row security and the module's view rule. Never the question or an answer.
 */
export function describeRfis(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      const access = rfiAccess(seat.principal, projectId);
      const rows = await readable(tx, projectId, ids);
      return rows
        .filter((row) => access.mayView(row))
        .map((row) => [row.id, presentation(row, projectId, locale)] as const);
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
