/** What the snag module gives the platform: its steps, notification content, pins and files. */
import { eq } from 'drizzle-orm';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { projects } from '../../../platform/database/schema/index.js';
import { type Clock, systemClock } from '../../../platform/events/clock.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { PinRecordSource } from '../../../platform/pins/pin-sources.js';
import type { AttachableRecordType } from '../../attachments/attachable-record-registry.js';
import { ParticipationRepository, type SeatPrincipal } from '../../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { anywhereResource } from '../inspections/inspection.access.js';
import { InspectionReviewers } from '../inspections/inspection.reviewers.js';
import { seesSnag } from './snag.access.js';
import { SNAG_RECORD_TYPE, SnagRepository } from './snag.repository.js';
import { SnagWorkflow } from './snag.workflow.js';

/** What the engine needs to run a snag's three steps. The API and the worker both use it. */
export function snagRegistration(workflow: SnagWorkflow): WorkflowRegistration {
  return { recordType: SNAG_RECORD_TYPE, module: workflow, resolver: workflow };
}

export function buildSnagWorkflow(clock: Clock = systemClock): SnagWorkflow {
  return new SnagWorkflow(
    new SnagRepository(),
    new InspectionReviewers(new ParticipationRepository()),
    new AuditWriter(),
    clock,
  );
}

/** Nothing more happens to a snag that is accepted or waived. */
const CLOSED: ReadonlySet<string> = new Set(['accepted', 'waived']);

const TYPE_LABELS = { en: 'Snag', ar: 'ملاحظة تشطيب' } as const;

/** A snag is described to a reader only if their own seat would show it to them now. */
export function describeSnags(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
  repository = new SnagRepository(),
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      const [project] = await tx
        .select({ name: projects.name })
        .from(projects)
        .where(eq(projects.id, projectId));
      const rows = await repository.findMany(tx, ids);
      return rows
        .filter((row) => row.projectId === projectId && seesSnag(seat.principal, projectId, row))
        .map((row) => {
          const presentation: RecordPresentation = {
            typeLabel: TYPE_LABELS[locale],
            reference: row.ref,
            projectName: project?.name ?? '',
            title: row.title,
            status: row.status,
            dueDate: row.dueOn,
            deepLink: `/projects/${projectId}/quality/snags/${row.id}`,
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

/** A snag on a drawing: shown to those who see it, placed by the company that logged it. */
export function snagPinSource(repository: SnagRepository): PinRecordSource {
  return {
    recordType: SNAG_RECORD_TYPE,
    async read(tx, { principal, projectId }, ids) {
      const rows = await repository.findMany(tx, ids);
      return new Map(
        rows
          .filter((row) => row.projectId === projectId && seesSnag(principal, projectId, row))
          .map((row) => [
            row.id,
            {
              reference: row.ref,
              titleEn: row.title,
              titleAr: row.title,
              closed: CLOSED.has(row.status),
            },
          ]),
      );
    },
    async mayPin(tx, { principal }, id) {
      return (await repository.find(tx, id))?.ownerOrgId === principal.orgId;
    },
  };
}

/**
 * Photos of a snag. Whoever repairs adds the proof; whoever logged it adds the photo of the defect
 * to their own record.
 */
export function snagAttachments(
  database: Database,
  repository: SnagRepository,
): AttachableRecordType {
  const read = (scope: { tenantId: string; projectId: string; partyOrgId?: string }, id: string) =>
    database.withScope(scope, (tx) => repository.find(tx, id));
  return {
    recordType: SNAG_RECORD_TYPE,
    recordClass: 'WSH',
    parentViewPermission: 'snag:view',
    parentWritePermission: 'snag:fix',
    author: {
      permission: 'snag:create',
      holds: async (scope, recordId, userId) => {
        const row = await read(scope, recordId);
        return row?.createdBy === userId && row.ownerOrgId === scope.partyOrgId;
      },
    },
    takesFiles: async (scope, recordId) => {
      const row = await read(scope, recordId);
      const { partyOrgId } = scope;
      return (
        row !== null &&
        !CLOSED.has(row.status) &&
        (row.ownerOrgId === partyOrgId || row.fixingOrgId === partyOrgId)
      );
    },
    resolve: async (scope, recordId) => {
      const { principal, projectId } = scope;
      if (principal === undefined) return undefined;
      const row = await read(scope, recordId);
      if (row?.projectId !== projectId || !seesSnag(principal, projectId, row)) return undefined;
      return {
        ...anywhereResource(principal, projectId, 'snag:view'),
        // The company putting it right holds the snag for as long as it is theirs.
        ownerOrgId: row.fixingOrgId === principal.orgId ? principal.orgId : row.ownerOrgId,
        discipline: row.disciplineCode,
        ...(row.locationPath === null ? {} : { locationPath: row.locationPath }),
      };
    },
  };
}
