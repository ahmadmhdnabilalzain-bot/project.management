import { COMPANY_STAFF_ROLE_IDS } from '@pm/policy';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { memberships, organisationMemberRoles } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

/** The active members who hold a staff-paper role in a company: the people warned of its papers. */
export async function paperKeepers(
  tx: TenantTransaction,
  organisationId: string,
): Promise<string[]> {
  const found = await tx
    .selectDistinct({ userId: memberships.userId })
    .from(memberships)
    .innerJoin(organisationMemberRoles, eq(organisationMemberRoles.membershipId, memberships.id))
    .where(
      and(
        eq(memberships.organisationId, organisationId),
        eq(memberships.status, 'active'),
        isNull(memberships.deletedAt),
        inArray(organisationMemberRoles.roleKey, [...COMPANY_STAFF_ROLE_IDS]),
      ),
    );
  return found.map(({ userId }) => userId);
}
