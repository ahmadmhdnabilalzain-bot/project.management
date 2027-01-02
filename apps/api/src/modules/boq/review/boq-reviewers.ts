/** Who of a company can take a step of a bill's review. */
import { decide, type DecideOptions, type Permission } from '@pm/policy';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { participants, projectMembers, users } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { principalFor, type ParticipationRepository } from '../../auth-session/index.js';

export interface BoqReviewerSearch {
  readonly tenantId: string;
  readonly projectId: string;
  readonly organisationId: string;
  /** The company whose bill it is. */
  readonly ownerOrgId: string;
  /** Any one of these is enough: the person has an outcome they can record. */
  readonly permissions: readonly Permission[];
}

export class BoqReviewers {
  constructor(
    private readonly participations: Pick<ParticipationRepository, 'loadParticipation'>,
    private readonly policy: DecideOptions = {},
  ) {}

  /**
   * A seat becomes a principal by the session's own rule, and the policy answers as it would on the
   * request, so a step never goes to somebody the request would refuse (RULINGS §26).
   */
  async eligible(tx: TenantTransaction, search: BoqReviewerSearch): Promise<string[]> {
    const { tenantId, projectId, organisationId, ownerOrgId, permissions } = search;
    const seated = await tx
      .select({ userId: projectMembers.userId })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      // Somebody without a sign-in cannot decide anything.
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
    // A review team is a handful of people, so one read of each seat is cheap.
    for (const { userId } of seated) {
      const seat = await this.participations.loadParticipation(tx, tenantId, userId, projectId);
      const principal = seat === null ? null : principalFor(seat)?.principal;
      if (!principal || principal.suspended === true || principal.orgId !== organisationId)
        continue;
      // The company of the step reads the bill by a grant, which row security decides.
      const resource = { tenantId, projectId, ownerOrgId, assignedOrgId: organisationId };
      const may = (permission: Permission) =>
        decide({ principal, permission, resource, options: this.policy }).effect === 'allow';
      if (permissions.some(may)) found.push(userId);
    }
    return found;
  }
}
