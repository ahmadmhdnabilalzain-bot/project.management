import { and, eq, isNull } from 'drizzle-orm';
import { participants } from '../database/schema/index.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';

/**
 * The main contractor that acts for a record-only company (L-061): the given company when it is one
 * (it records its own subcontractors), else the longest appointed. A project can have more than
 * one, and participants do not record who appointed whom. Never chosen by an identifier.
 */
export async function actingMainContractor(
  tx: TenantTransaction,
  projectId: string,
  preferredOrgId: string,
): Promise<string | null> {
  const rows = await tx
    .select({ organisationId: participants.organisationId })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.partyType, 'main_contractor'),
        eq(participants.status, 'active'),
        eq(participants.accessMode, 'user'),
        isNull(participants.deletedAt),
      ),
    )
    .orderBy(participants.createdAt, participants.id);
  const own = rows.find((row) => row.organisationId === preferredOrgId);
  return (own ?? rows[0])?.organisationId ?? null;
}
