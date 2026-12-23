import { and, desc, eq, inArray, isNull, ne } from 'drizzle-orm';
import type { CivilDate } from '../../../platform/calendar/civil-date.js';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import {
  locationNodes,
  projects,
  submittalRevisions,
  submittals,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import type { SeatPrincipal } from '../../auth-session/index.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { endOfDubaiDay } from './domain/review-due.js';
import { submittalAccess } from './submittal.access.js';
import { stateSeen } from './submittal.repository.js';

const TYPE_LABELS = { en: 'Submittal', ar: 'تقديم' } as const;

/**
 * Each submittal with the latest revision this company may read, as the register reads it: row
 * security decides which records and revisions come back.
 */
async function readable(tx: TenantTransaction, projectId: string, ids: readonly string[]) {
  const latest = tx
    .selectDistinctOn([submittalRevisions.submittalId])
    .from(submittalRevisions)
    .where(
      and(
        inArray(submittalRevisions.submittalId, [...ids]),
        ne(submittalRevisions.state, 'discarded'),
      ),
    )
    .orderBy(submittalRevisions.submittalId, desc(submittalRevisions.revisionNo))
    .as('latest');
  return tx
    .select({
      id: submittals.id,
      reference: submittals.ref,
      ownerOrgId: submittals.ownerOrgId,
      createdBy: submittals.createdBy,
      // As the register says it: a withdrawal reaches who holds only an older revision.
      state: stateSeen(latest.state, latest.createdAt).mapWith(String),
      titleEn: latest.titleEn,
      titleAr: latest.titleAr,
      reviewDueOn: latest.reviewDueOn,
      resubmissionDueOn: latest.resubmissionDueOn,
      disciplineCode: latest.disciplineCode,
      locationPath: locationNodes.path,
      projectName: projects.name,
    })
    .from(submittals)
    .innerJoin(latest, eq(latest.submittalId, submittals.id))
    .innerJoin(projects, eq(projects.id, submittals.projectId))
    .leftJoin(locationNodes, eq(locationNodes.id, latest.locationNodeId))
    .where(and(eq(submittals.projectId, projectId), isNull(submittals.deletedAt)));
}

type Readable = Awaited<ReturnType<typeof readable>>[number];

/** While in review the day the review is due; once sent back, the day to send it again. */
function dueOf(row: Readable): string | null {
  const sentBack = row.state === 'returned' || row.state === 'rejected';
  const review = row.state === 'in_review' ? row.reviewDueOn : null;
  const day = sentBack ? row.resubmissionDueOn : review;
  return day === null ? null : endOfDubaiDay(day as CivilDate).toISOString();
}

function presentation(row: Readable, projectId: string, locale: 'en' | 'ar'): RecordPresentation {
  const [first, second] = locale === 'ar' ? [row.titleAr, row.titleEn] : [row.titleEn, row.titleAr];
  const title = first ?? second ?? row.reference ?? TYPE_LABELS[locale];
  return {
    typeLabel: TYPE_LABELS[locale],
    reference: row.reference ?? title,
    projectName: row.projectName,
    title,
    status: row.state,
    dueDate: dueOf(row),
    deepLink: `/projects/${projectId}/document-control/submittals/${row.id}`,
  };
}

/**
 * The content port of submittals for notifications: a submittal is shown to a reader only if their
 * own seat would show it to them now, by row security and the module's own view rule.
 */
export function describeSubmittals(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  const within = (seat: SeatPrincipal, ids: readonly string[], locale: 'en' | 'ar') =>
    database.withScope(seat.scope, async (tx) => {
      const projectId = seat.scope.projectId ?? '';
      const access = submittalAccess(seat.principal, projectId);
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
