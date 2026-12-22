import { and, eq, isNull } from 'drizzle-orm';
import { findLocationPaths } from '../../../platform/database/location-paths.js';
import {
  memberships,
  participants,
  projectMemberRoles,
  projectMembers,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Participation } from '../domain/participation.js';

/** Reads the caller's seat under row-level security. Run inside `withTenant`. */
export class ParticipationRepository {
  findLocationPaths(
    tx: TenantTransaction,
    projectId: string,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    return findLocationPaths(tx, projectId, ids);
  }

  /** The live seat of the user on the project, or `null`. A user has at most one. */
  async findSeat(
    tx: TenantTransaction,
    tenantId: string,
    userId: string,
    projectId: string,
  ): Promise<Omit<Participation, 'locationPaths'> | null> {
    const [seat] = await tx
      .select({
        memberId: projectMembers.id,
        participantId: participants.id,
        organisationId: participants.organisationId,
        partyType: participants.partyType,
        accessMode: participants.accessMode,
        participantStatus: participants.status,
        membershipStatus: memberships.status,
      })
      .from(projectMembers)
      .innerJoin(
        participants,
        and(eq(participants.id, projectMembers.participantId), isNull(participants.deletedAt)),
      )
      .leftJoin(
        memberships,
        and(
          eq(memberships.userId, projectMembers.userId),
          eq(memberships.organisationId, participants.organisationId),
          isNull(memberships.deletedAt),
        ),
      )
      .where(
        and(
          eq(projectMembers.userId, userId),
          eq(projectMembers.projectId, projectId),
          isNull(projectMembers.deletedAt),
        ),
      )
      .limit(1);
    if (seat === undefined) {
      return null;
    }
    const roles = await tx
      .select({
        roleKey: projectMemberRoles.roleKey,
        abacConditions: projectMemberRoles.abacConditions,
      })
      .from(projectMemberRoles)
      .where(eq(projectMemberRoles.projectMemberId, seat.memberId));
    const { memberId: _memberId, ...fields } = seat;
    return { tenantId, userId, projectId, ...fields, roles };
  }
}
