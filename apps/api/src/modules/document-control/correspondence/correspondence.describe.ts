import { and, eq, inArray } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import {
  correspondence,
  locationNodes,
  projects,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { correspondenceAccess } from './correspondence.access.js';

const TYPE_LABELS = {
  engineer_instruction: { en: 'Engineer’s instruction', ar: 'تعليمات المهندس' },
  architect_instruction: { en: 'Architect’s instruction', ar: 'تعليمات المعماري' },
  letter: { en: 'Letter', ar: 'خطاب' },
  memo: { en: 'Memo', ar: 'مذكرة' },
} as const;

const readable = (tx: TenantTransaction, projectId: string, ids: readonly string[]) =>
  tx
    .select({
      id: correspondence.id,
      kind: correspondence.kind,
      reference: correspondence.ref,
      subject: correspondence.subject,
      state: correspondence.state,
      acknowledgeBy: correspondence.acknowledgeBy,
      replyBy: correspondence.replyBy,
      ownerOrgId: correspondence.ownerOrgId,
      addressedOrgId: correspondence.addressedOrgId,
      createdBy: correspondence.createdBy,
      disciplineCode: correspondence.disciplineCode,
      locationPath: locationNodes.path,
      projectName: projects.name,
    })
    .from(correspondence)
    .innerJoin(projects, eq(projects.id, correspondence.projectId))
    .leftJoin(locationNodes, eq(locationNodes.id, correspondence.locationNodeId))
    .where(and(eq(correspondence.projectId, projectId), inArray(correspondence.id, [...ids])));

type Readable = Awaited<ReturnType<typeof readable>>[number];

/** The day the record waits for: confirmation first, then the answer asked for. */
function dueDate(row: Readable): string | null {
  if (row.state === 'sent') return row.acknowledgeBy;
  return row.state === 'acknowledged' ? row.replyBy : null;
}

const presentation = (
  row: Readable,
  projectId: string,
  locale: 'en' | 'ar',
): RecordPresentation => ({
  typeLabel: TYPE_LABELS[row.kind as keyof typeof TYPE_LABELS][locale],
  // The subject is typed in one language; a draft has no number yet.
  reference: row.reference ?? row.subject,
  projectName: row.projectName,
  title: row.subject,
  status: row.state,
  dueDate: dueDate(row),
  deepLink: `/projects/${projectId}/document-control/correspondence/${row.id}`,
});

/**
 * The content port of instructions, letters and memos: shown only if the reader's own seat would
 * show it to them now, by row security and the module's view rule. Never the text.
 */
export function describeCorrespondence(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      const access = correspondenceAccess(seat.principal, projectId);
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
