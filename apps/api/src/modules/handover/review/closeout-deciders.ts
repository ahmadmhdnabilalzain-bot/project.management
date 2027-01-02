import { decide, type Permission, type Principal, type RoleId } from '@pm/policy';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { participants, projectMembers, users } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { principalFor, type ParticipationRepository } from '../../auth-session/index.js';

export interface DeciderSearch {
  readonly tenantId: string;
  readonly projectId: string;
  readonly organisationId: string;
  readonly permission: Permission;
  readonly record: { readonly ownerOrgId: string; readonly disciplineCode: string | null };
  /** Only people who hold one of these roles, where the permission alone is too wide. */
  readonly roles?: readonly RoleId[];
}

/** Who of a company could take a step, by the session's own rule (RULINGS §26). */
export class CloseoutDeciders {
  constructor(
    private readonly participations: Pick<ParticipationRepository, 'loadParticipation'>,
  ) {}

  async of(tx: TenantTransaction, search: DeciderSearch): Promise<string[]> {
    const { tenantId, projectId, organisationId, permission, record, roles } = search;
    const allowed = (principal: Principal) =>
      (roles === undefined || principal.assignments.some((a) => roles.includes(a.roleId))) &&
      decide({
        principal,
        permission,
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
      if (principal && principal.suspended !== true && allowed(principal)) found.push(userId);
    }
    return found;
  }
}
