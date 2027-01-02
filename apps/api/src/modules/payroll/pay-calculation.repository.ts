/** Where a company's people may have been recorded. */
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { participants } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/** The projects where the company has, or had, a seat with a login. */
export async function projectsOfCompany(tx: TenantTransaction, orgId: string): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ id: participants.projectId })
    .from(participants)
    .where(
      and(
        eq(participants.organisationId, orgId),
        eq(participants.accessMode, 'user'),
        inArray(participants.status, ['active', 'suspended']),
        isNull(participants.deletedAt),
      ),
    )
    .orderBy(asc(participants.projectId));
  return rows.map((row) => row.id);
}
