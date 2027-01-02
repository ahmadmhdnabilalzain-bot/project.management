/** Who of the developer's side may approve authority items: they decide and they are told. */
import { decide } from '@pm/policy';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { participants, projectMembers, users } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { SeatReader } from '../../platform/notifications/seat-reader.js';
import { registerResource } from './authority.access.js';

export async function developerApprovers(
  tx: TenantTransaction,
  seatOf: SeatReader,
  { tenantId, projectId }: { readonly tenantId: string; readonly projectId: string },
): Promise<{ readonly userId: string; readonly organisationId: string }[]> {
  const seated = await tx
    .select({ userId: projectMembers.userId, organisationId: participants.organisationId })
    .from(projectMembers)
    .innerJoin(participants, eq(participants.id, projectMembers.participantId))
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        eq(participants.partyType, 'developer'),
        isNull(projectMembers.deletedAt),
        isNull(users.deletedAt),
        isNotNull(users.identityId),
      ),
    )
    .orderBy(projectMembers.userId);
  const found: { userId: string; organisationId: string }[] = [];
  // In turn: the transaction holds one connection.
  for (const { userId, organisationId } of seated) {
    const principal = (await seatOf(tx, { tenantId, userId, projectId }))?.principal;
    // `decide` itself refuses an approval to a suspended seat.
    if (principal === undefined) continue;
    const resource = registerResource(principal, projectId);
    if (decide({ principal, permission: 'noc:approve', resource }).effect === 'allow') {
      found.push({ userId, organisationId });
    }
  }
  return found;
}
