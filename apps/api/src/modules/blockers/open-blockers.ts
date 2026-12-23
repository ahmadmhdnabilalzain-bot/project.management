import { and, count, eq, inArray, isNull, or } from 'drizzle-orm';
import { blockers } from '../../platform/database/schema/blockers.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/**
 * How many blockers of the project a company still holds or raised: not yet closed or cancelled.
 * A number only. Every company on the project reads the register, so it tells nothing new.
 */
export async function countOpenBlockersOf(
  tx: TenantTransaction,
  projectId: string,
  orgId: string,
): Promise<number> {
  const [found] = await tx
    .select({ open: count() })
    .from(blockers)
    .where(
      and(
        eq(blockers.projectId, projectId),
        inArray(blockers.status, ['open', 'resolved']),
        isNull(blockers.deletedAt),
        or(
          eq(blockers.ownerOrgId, orgId),
          eq(blockers.blockingOrgId, orgId),
          eq(blockers.proxyOrgId, orgId),
        ),
      ),
    );
  return found?.open ?? 0;
}
