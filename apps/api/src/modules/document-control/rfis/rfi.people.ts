/** Who of a company sits on the project, as the policy would see each on their next request. */
import type { Principal } from '@pm/policy';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { participants, projectMembers, users } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { ParticipationRepository, principalFor } from '../../auth-session/index.js';

const participations = new ParticipationRepository();

export async function peopleOfCompany(
  tx: TenantTransaction,
  where: { readonly tenantId: string; readonly projectId: string; readonly organisationId: string },
): Promise<Principal[]> {
  const { tenantId, projectId, organisationId } = where;
  const seated = await tx
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .innerJoin(participants, eq(participants.id, projectMembers.participantId))
    // Somebody without a sign-in can do nothing.
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        eq(participants.organisationId, organisationId),
        isNull(projectMembers.deletedAt),
        isNull(users.deletedAt),
        isNotNull(users.identityId),
      ),
    )
    .orderBy(projectMembers.userId);
  const people: Principal[] = [];
  // A project team is a handful of people, so one read of each seat is cheap.
  for (const { userId } of seated) {
    const seat = await participations.loadParticipation(tx, tenantId, userId, projectId);
    const principal = seat === null ? null : principalFor(seat)?.principal;
    if (principal?.orgId === organisationId) people.push(principal);
  }
  return people;
}
