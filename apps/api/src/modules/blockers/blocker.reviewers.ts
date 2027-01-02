import type { Permission } from '@pm/policy';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { participants, projectMembers, users } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { principalFor, type ParticipationRepository } from '../auth-session/index.js';
import { type BlockerPlacement, may } from './blocker.visibility.js';

/** Who of a company could take a step of a blocker, by the session's own rule (RULINGS §26). */
export class BlockerReviewers {
  constructor(
    private readonly participations: Pick<ParticipationRepository, 'loadParticipation'>,
  ) {}

  async holders(
    tx: TenantTransaction,
    search: {
      readonly tenantId: string;
      readonly projectId: string;
      readonly organisationId: string;
      readonly permission: Permission;
      readonly placement: BlockerPlacement;
    },
  ): Promise<string[]> {
    const { tenantId, projectId, organisationId, permission, placement } = search;
    const seated = await tx
      .select({ userId: projectMembers.userId })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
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
    const found: string[] = [];
    for (const { userId } of seated) {
      const seat = await this.participations.loadParticipation(tx, tenantId, userId, projectId);
      const principal = seat === null ? null : principalFor(seat)?.principal;
      // The policy gives a suspended company no step: it may only read.
      if (principal && may({ principal, projectId }, permission, placement)) {
        found.push(userId);
      }
    }
    return found;
  }
}
