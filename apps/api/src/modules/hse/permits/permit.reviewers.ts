import type { Permission } from '@pm/policy';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { participants, projectMembers, users } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { principalFor, type ParticipationRepository } from '../../auth-session/index.js';
import { type Judged, may } from './permit.access.js';

/** Who of the permit's company could decide a step, by the session's own rule (RULINGS §26). */
export class PermitReviewers {
  constructor(
    private readonly participations: Pick<ParticipationRepository, 'loadParticipation'>,
  ) {}

  async deciders(
    tx: TenantTransaction,
    search: {
      readonly tenantId: string;
      readonly projectId: string;
      readonly permission: Permission;
      readonly permit: Judged;
    },
  ): Promise<string[]> {
    const { tenantId, projectId, permission, permit } = search;
    const seated = await tx
      .select({ userId: projectMembers.userId })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      .innerJoin(users, eq(users.id, projectMembers.userId))
      .where(
        and(
          eq(projectMembers.projectId, projectId),
          eq(participants.organisationId, permit.ownerOrgId),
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
      if (
        principal &&
        principal.suspended !== true &&
        may(principal, projectId, permission, permit)
      ) {
        found.push(userId);
      }
    }
    return found;
  }
}
