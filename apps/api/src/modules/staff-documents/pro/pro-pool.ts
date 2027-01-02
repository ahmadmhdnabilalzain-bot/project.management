import { and, asc, eq, isNull } from 'drizzle-orm';
import {
  memberships,
  organisationMemberRoles,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

/** The active members of a company who hold the PRO role, by name; or the one asked for. */
export async function activePros(
  tx: TenantTransaction,
  organisationId: string,
  userId?: string,
): Promise<{ userId: string; name: string }[]> {
  return tx
    .select({ userId: memberships.userId, name: users.displayName })
    .from(memberships)
    .innerJoin(organisationMemberRoles, eq(organisationMemberRoles.membershipId, memberships.id))
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.organisationId, organisationId),
        eq(memberships.status, 'active'),
        isNull(memberships.deletedAt),
        eq(organisationMemberRoles.roleKey, 'pro'),
        userId === undefined ? undefined : eq(memberships.userId, userId),
      ),
    )
    .orderBy(asc(users.displayName), asc(memberships.userId));
}
