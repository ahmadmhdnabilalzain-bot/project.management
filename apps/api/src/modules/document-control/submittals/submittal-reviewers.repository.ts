import { type Permission, ROLE_GRANTS, type RoleId } from '@pm/policy';
import { and, eq, isNull } from 'drizzle-orm';
import {
  organisations,
  participants,
  projectMemberRoles,
  projectMembers,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export interface ReviewingParty {
  readonly organisationId: string;
  readonly name: string;
}

const grantsOf = (roleKey: string): readonly Permission[] =>
  Object.hasOwn(ROLE_GRANTS, roleKey) ? ROLE_GRANTS[roleKey as RoleId].permissions : [];

/** Who on the project can take a review step. */
export class SubmittalReviewersRepository {
  /** The active party of this type that signs in, or null. The first appointed when several. */
  async party(
    tx: TenantTransaction,
    projectId: string,
    partyType: string,
  ): Promise<ReviewingParty | null> {
    const [row] = await tx
      .select({ organisationId: participants.organisationId, name: organisations.legalNameEn })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.partyType, partyType),
          eq(participants.status, 'active'),
          eq(participants.accessMode, 'user'),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(participants.createdAt, participants.id)
      .limit(1);
    return row ?? null;
  }

  /** The users of the company with a live seat whose role grants the permission. */
  async holders(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
    permission: Permission,
  ): Promise<string[]> {
    const rows = await tx
      .select({ userId: projectMembers.userId, roleKey: projectMemberRoles.roleKey })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      .innerJoin(projectMemberRoles, eq(projectMemberRoles.projectMemberId, projectMembers.id))
      .where(
        and(
          eq(projectMembers.projectId, projectId),
          eq(participants.organisationId, organisationId),
          eq(participants.status, 'active'),
          isNull(projectMembers.deletedAt),
        ),
      )
      .orderBy(projectMembers.userId);
    const holding = rows.filter((row) => grantsOf(row.roleKey).includes(permission));
    return [...new Set(holding.map((row) => row.userId))];
  }
}
