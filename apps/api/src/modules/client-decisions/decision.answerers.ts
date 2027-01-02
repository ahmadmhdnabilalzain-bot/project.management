/** Who of the company asked could answer, by the session's own rule (RULINGS §26). */
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { participants, projectMembers, users } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { principalFor, type ParticipationRepository } from '../auth-session/index.js';
import { decisionAccess } from './decision.access.js';
import type { DecisionAttributes } from './decision.model.js';

export interface AnswererSearch {
  readonly tenantId: string;
  readonly projectId: string;
  readonly organisationId: string;
  readonly record: DecisionAttributes;
}

export class DecisionAnswerers {
  constructor(
    private readonly participations: Pick<ParticipationRepository, 'loadParticipation'>,
  ) {}

  async of(tx: TenantTransaction, search: AnswererSearch): Promise<string[]> {
    const { tenantId, projectId, organisationId, record } = search;
    const seated = await tx
      .select({ userId: projectMembers.userId })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      // Somebody without a sign-in cannot answer anything.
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
      if (
        principal &&
        principal.suspended !== true &&
        principal.orgId === organisationId &&
        decisionAccess(principal, projectId).mayAnswer(record)
      ) {
        found.push(userId);
      }
    }
    return found;
  }
}
