import { and, eq, isNull } from 'drizzle-orm';
import { participants } from '../database/schema/index.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';

/** The main contractors that sign in, longest appointed first. */
export async function signingMainContractors(
  tx: TenantTransaction,
  projectId: string,
): Promise<string[]> {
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
  return rows.map((row) => row.organisationId);
}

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
  const mains = await signingMainContractors(tx, projectId);
  return mains.find((orgId) => orgId === preferredOrgId) ?? mains[0] ?? null;
}
