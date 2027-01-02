/** Whether a company is a party that reads the whole programme: the list the row security uses. */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { WHOLE_PROGRAMME_PARTIES } from '../../platform/database/schema/programme-company.js';
import { participants } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

export async function isWholeProgrammeParty(
  tx: TenantTransaction,
  projectId: string,
  orgId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: participants.id })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.organisationId, orgId),
        inArray(participants.partyType, [...WHOLE_PROGRAMME_PARTIES]),
        inArray(participants.status, ['active', 'suspended']),
        isNull(participants.deletedAt),
      ),
    )
    .limit(1);
  return rows.length > 0;
}
