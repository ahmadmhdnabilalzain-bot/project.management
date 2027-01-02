/**
 * Who reads the approval of a variation or a deviation, and so its signatures: the raising company
 * and every company on the contract (as `assertCanRead` of both chains).
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { participants } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { contractParties } from '../../contracts/index.js';

export async function readsApproval(
  tx: TenantTransaction,
  row: { readonly raisedByOrgId: string; readonly contractId: string },
  organisationId: string,
): Promise<boolean> {
  if (row.raisedByOrgId === organisationId) return true;
  const ids = (await contractParties(tx, row.contractId)).map((party) => party.participantId);
  if (ids.length === 0) return false;
  const own = await tx
    .select({ id: participants.id })
    .from(participants)
    .where(
      and(
        inArray(participants.id, ids),
        eq(participants.organisationId, organisationId),
        isNull(participants.deletedAt),
      ),
    );
  return own.length > 0;
}
