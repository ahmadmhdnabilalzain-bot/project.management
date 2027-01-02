/** Who of the chair company could approve minutes, by the session's own rule (RULINGS §26). */
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { participants, projectMembers, users } from '../../../../platform/database/schema/index.js';
import { principalFor, type ParticipationRepository } from '../../../auth-session/index.js';
import { mayApproveMinutes } from '../minutes.access.js';

export class MinutesApprovers {
  constructor(
    private readonly participations: Pick<ParticipationRepository, 'loadParticipation'>,
  ) {}

  async of(
    tx: TenantTransaction,
    company: {
      readonly tenantId: string;
      readonly projectId: string;
      readonly organisationId: string;
    },
  ): Promise<string[]> {
    const { tenantId, projectId, organisationId } = company;
    const seated = await tx
      .selectDistinct({ userId: projectMembers.userId })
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
      if (principal && principal.suspended !== true && mayApproveMinutes(principal, projectId)) {
        found.push(userId);
      }
    }
    return found;
  }
}
