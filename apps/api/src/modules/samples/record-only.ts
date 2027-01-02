/**
 * Companies that are on a project only as a record (a subcontractor or supplier without a login,
 * L-061), so another company enters and moves their samples for them.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { participants } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/** Those of the companies named whose every active seat on the project is a record. */
export async function recordOnlyAmong(
  tx: TenantTransaction,
  projectId: string,
  organisationIds: readonly string[],
): Promise<Set<string>> {
  if (organisationIds.length === 0) return new Set();
  const seats = await tx
    .select({ organisationId: participants.organisationId, accessMode: participants.accessMode })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        inArray(participants.organisationId, [...organisationIds]),
        eq(participants.status, 'active'),
        isNull(participants.deletedAt),
      ),
    );
  const working = new Set(
    seats.filter((s) => s.accessMode !== 'record_only').map((s) => s.organisationId),
  );
  return new Set(seats.map((s) => s.organisationId).filter((id) => !working.has(id)));
}
