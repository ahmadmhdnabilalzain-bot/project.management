import { and, eq, sql } from 'drizzle-orm';
import { inspectionAttempts, inspectionRequests } from '../../../platform/database/schema/index.js';
import type { SearchRecord, SearchSource } from '../../../platform/search/index.js';
import { reachOf, visibilityOf } from './inspection.access.js';
import { readingOf } from './inspection.read.js';
import type { AttemptRow, InspectionRepository, StoredRequest } from './inspection.repository.js';

/** The words of a request that this caller's page of it shows. */
function foundAs(
  principal: Parameters<typeof readingOf>[0],
  projectId: string,
  request: StoredRequest,
  attempts: readonly AttemptRow[],
): SearchRecord {
  const visibility = visibilityOf(principal, projectId, request);
  const readsDetail = visibility === 'full' || visibility === 'read_only';
  const bare = { id: request.id, reference: request.ref, titleEn: null, titleAr: null };
  // The status only: no word of the request, and no sign of when it was last worked on.
  if (!readsDetail) return { ...bare, body: [], updatedAt: request.createdAt };
  const current = attempts.find((one) => one.attemptNo === request.currentAttemptNo);
  if (!current) throw new Error(`Request ${request.id} has no current attempt.`);
  const lastSent = attempts.findLast((one) => one.submittedAt !== null);
  const { sent, attempt, showsAttempt } = readingOf(principal, request, current, lastSent);
  return {
    ...bare,
    body: [
      sent ? sent.sentNoItpReason : request.noItpReason,
      showsAttempt ? attempt.notes : null,
      // A result is shown once recorded, a return once made.
      ...attempts.flatMap((one) => [
        one.result !== null && one.inspectedAt !== null ? one.resultComment : null,
        one.returnedAt !== null ? one.returnedReason : null,
      ]),
    ],
    updatedAt:
      attempt.returnedAt ?? attempt.inspectedAt ?? attempt.submittedAt ?? request.createdAt,
  };
}

/**
 * Inspection requests in search. The register's own condition decides which requests are reached,
 * and the visibility rule how much of each: a company that reads only the status finds a request by
 * its reference and by nothing written in it.
 */
export function inspectionSearchSource(repository: InspectionRepository): SearchSource {
  return {
    kind: 'inspection',
    recordType: 'wir',
    find: async (tx, { principal, projectId }, match) => {
      const written = sql`(select string_agg(
          concat_ws(' ', a.notes, a.result_comment, a.returned_reason, a.sent_no_itp_reason), ' ')
        from ${inspectionAttempts} a where a.request_id = ${inspectionRequests.id})`;
      const candidates = await tx
        .select({ id: inspectionRequests.id })
        .from(inspectionRequests)
        .where(
          and(
            eq(inspectionRequests.projectId, projectId),
            match(sql`${inspectionRequests.ref}`, inspectionRequests.noItpReason, written),
          ),
        );
      if (candidates.length === 0) return [];
      const places = await repository.places(tx, projectId);
      const rows = await repository.list(
        tx,
        projectId,
        reachOf(principal, projectId, places),
        { ids: candidates.map((row) => row.id) },
        candidates.length,
      );
      if (rows.length === 0) return [];
      const attempts = await repository.attemptsOf(
        tx,
        rows.map((row) => row.id),
      );
      return rows
        .filter((row) => visibilityOf(principal, projectId, row) !== 'hidden')
        .map((row) =>
          foundAs(
            principal,
            projectId,
            row,
            attempts.filter((one) => one.requestId === row.id),
          ),
        );
    },
  };
}
