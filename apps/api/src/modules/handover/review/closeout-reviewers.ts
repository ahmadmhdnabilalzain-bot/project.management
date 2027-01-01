import { decide, type Principal } from '@pm/policy';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { participants, projectMembers, users } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { principalFor, type ParticipationRepository } from '../../auth-session/index.js';
import { ProjectCompanies } from '../handover.parties.js';

/** Who of the reviewing company could decide an item, by the session's own rule (RULINGS §26). */
export class CloseoutReviewers {
  constructor(
    private readonly participations: Pick<ParticipationRepository, 'loadParticipation'>,
  ) {}

  async of(
    tx: TenantTransaction,
    search: {
      readonly tenantId: string;
      readonly projectId: string;
      readonly organisationId: string;
      readonly record: { readonly ownerOrgId: string; readonly disciplineCode: string | null };
    },
  ): Promise<string[]> {
    const { tenantId, projectId, organisationId, record } = search;
    const companies = await ProjectCompanies.of(tx, projectId);
    // Nobody of the contractor's side reviews, whatever role they hold.
    if (!companies.mayReview(organisationId)) return [];
    const mayReview = (principal: Principal) =>
      decide({
        principal,
        permission: 'closeout:review',
        resource: {
          tenantId,
          projectId,
          ownerOrgId: record.ownerOrgId,
          ...(record.disciplineCode === null ? {} : { discipline: record.disciplineCode }),
        },
      }).effect === 'allow';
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
      if (principal && principal.suspended !== true && mayReview(principal)) found.push(userId);
    }
    return found;
  }
}
