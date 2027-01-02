import { type ReviewStepKey, takesStep } from './domain/review-chain.js';
import type { SubmittalKind } from './domain/submittal-requirements.js';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import {
  organisations,
  participants,
  projectMembers,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Permission, Principal } from '@pm/policy';
import { principalFor, type ParticipationRepository } from '../../auth-session/index.js';
import { routedConsultant } from './routing/routing-rule.repository.js';
import { submittalAccess } from './submittal.access.js';
import type { SubmittalAttributes } from './submittal.model.js';

export interface ReviewingParty {
  readonly organisationId: string;
  readonly name: string;
}

export interface ReviewerSearch {
  readonly tenantId: string;
  readonly projectId: string;
  /** The company of the step. */
  readonly organisationId: string;
  /** Any one of these is enough: the person has at least one outcome they can record. */
  readonly permissions: readonly Permission[];
  /** What is to be decided on: the role's discipline and location have to reach it. */
  readonly record: SubmittalAttributes;
  /** Which of the company's people the step is offered to, by their roles on the project. */
  readonly takes: (roles: readonly string[]) => boolean;
  /** Leaves the limit by location out: asked only to say why nobody was found. */
  readonly anyLocation?: boolean;
}

const withoutLocationLimit = (principal: Principal): Principal => ({
  ...principal,
  assignments: principal.assignments.map((assignment) => ({
    ...assignment,
    locationPrefixes: 'all',
  })),
});

/** Who on the project can take a review step. */
export class SubmittalReviewersRepository {
  constructor(
    private readonly participations: Pick<
      ParticipationRepository,
      'findSeat' | 'loadParticipation'
    >,
  ) {}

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

  /** The consultant a rule sends the discipline to, if the project has one for it. */
  routed(tx: TenantTransaction, projectId: string, disciplineCode: string) {
    return routedConsultant(tx, projectId, disciplineCode);
  }

  /**
   * The users of the company who could decide on the record if they signed in now: a seat becomes a
   * principal by the session's own rule, and the policy answers as it would on the request. So a
   * step never goes to somebody the request would refuse (RULINGS §26).
   */
  /**
   * Whether the user's seat is still offered the step. A step's candidates are fixed when it opens;
   * the roles that chose them are asked for again when it is decided.
   */
  async mayStillTake(
    tx: TenantTransaction,
    seat: { readonly tenantId: string; readonly userId: string; readonly projectId: string },
    kind: SubmittalKind,
    stepKey: ReviewStepKey,
  ): Promise<boolean> {
    const found = await this.participations.findSeat(
      tx,
      seat.tenantId,
      seat.userId,
      seat.projectId,
    );
    return takesStep(kind, stepKey, found?.roles.map((role) => role.roleKey) ?? []);
  }

  async eligible(tx: TenantTransaction, search: ReviewerSearch): Promise<string[]> {
    const { tenantId, projectId, organisationId, permissions, record } = search;
    const mayDecide = (principal: Principal) => {
      const access = submittalAccess(
        search.anyLocation === true ? withoutLocationLimit(principal) : principal,
        projectId,
      );
      return permissions.some((permission) => access.mayDecide(record, permission));
    };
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
    const eligible: string[] = [];
    // A review team is a handful of people, so one read of each seat is cheap.
    for (const { userId } of seated) {
      const seat = await this.participations.loadParticipation(tx, tenantId, userId, projectId);
      const principal = seat === null ? null : principalFor(seat)?.principal;
      if (
        principal &&
        principal.suspended !== true &&
        principal.orgId === organisationId &&
        search.takes(seat?.roles.map((role) => role.roleKey) ?? []) &&
        mayDecide(principal)
      ) {
        eligible.push(userId);
      }
    }
    return eligible;
  }
}
