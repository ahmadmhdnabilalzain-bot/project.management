/**
 * What a company's standing on a project lets an automatic hand-off do (design 02 §2.8). It must
 * never stop the act that caused it: a suspended company can be given nothing new, so its copy
 * waits for it, and a removed company is owed none.
 */
import { and, eq } from 'drizzle-orm';
import { participants } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export type RecipientStanding = 'send' | 'hold' | 'none';

export async function recipientStanding(
  tx: TenantTransaction,
  projectId: string,
  orgId: string,
): Promise<RecipientStanding> {
  const rows = await tx
    .select({ status: participants.status })
    .from(participants)
    .where(and(eq(participants.projectId, projectId), eq(participants.organisationId, orgId)));
  const statuses = rows.map((row) => row.status);
  if (statuses.some((status) => status === 'invited' || status === 'active')) return 'send';
  if (statuses.includes('suspended')) return 'hold';
  // A company that was never on the project is a fault, which the grant itself refuses.
  return statuses.length === 0 ? 'send' : 'none';
}
