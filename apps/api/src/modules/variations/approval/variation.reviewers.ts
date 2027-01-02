/** Who of a company on the contract may take a step, by the session's own rule (RULINGS §26). */
import type { Permission } from '@pm/policy';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { participants, projectMembers, users } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { principalFor, type ParticipationRepository } from '../../auth-session/index.js';
import { contractParties, type ContractCaller, type ContractRole } from '../../contracts/index.js';
import {
  recordsAnOutcome,
  type Candidate,
  type StepDefinition,
} from '../../platform/workflow/index.js';

/** Whether a person's roles give a permission on the project. */
export type MayOnProject = (
  person: Pick<ContractCaller, 'principal' | 'projectId'>,
  permission: Permission,
) => boolean;

/** The consultant who assesses holds one of these on the contract (R-VAR-5). */
export const ASSESSOR_ROLES: readonly ContractRole[] = ['engineer', 'pmc'];
export const OWNER_ROLES: readonly ContractRole[] = ['employer'];

export interface ReviewerSearch {
  readonly tenantId: string;
  readonly projectId: string;
  readonly contractId: string;
  readonly roles: readonly ContractRole[];
}

export class VariationReviewers {
  constructor(
    private readonly participations: Pick<ParticipationRepository, 'loadParticipation'>,
    private readonly may: MayOnProject,
  ) {}

  /** The active participants with a login that hold one of `roles` on the contract. */
  async companies(
    tx: TenantTransaction,
    { contractId, roles }: Pick<ReviewerSearch, 'contractId' | 'roles'>,
  ): Promise<{ id: string; organisationId: string }[]> {
    const ids = (await contractParties(tx, contractId))
      .filter((party) => roles.includes(party.role))
      .map((party) => party.participantId);
    if (ids.length === 0) return [];
    return tx
      .select({ id: participants.id, organisationId: participants.organisationId })
      .from(participants)
      .where(
        and(
          inArray(participants.id, ids),
          eq(participants.status, 'active'),
          eq(participants.accessMode, 'user'),
          isNull(participants.deletedAt),
        ),
      );
  }

  /**
   * The one company that assesses: the engineer, or the PMC where the contract names no engineer.
   * A consultant's roles reach their own company's records only (A2), so the step is offered to the
   * company the record is assigned to and to no other.
   */
  async assessor(
    tx: TenantTransaction,
    contractId: string,
  ): Promise<{ role: ContractRole; organisationId: string } | undefined> {
    for (const role of ASSESSOR_ROLES) {
      const [company] = await this.companies(tx, { contractId, roles: [role] });
      if (company) return { role, organisationId: company.organisationId };
    }
    return undefined;
  }

  /** The roles a step is offered to: a consultant's step goes to the one company that assesses. */
  async stepRoles(
    tx: TenantTransaction,
    contractId: string,
    roles: ReviewerSearch['roles'],
  ): Promise<ReviewerSearch['roles']> {
    if (roles !== ASSESSOR_ROLES) return roles;
    const assessor = await this.assessor(tx, contractId);
    return assessor ? [assessor.role] : [];
  }

  async holding(
    tx: TenantTransaction,
    search: ReviewerSearch,
    permission: Permission,
    step: StepDefinition,
  ): Promise<Candidate[]> {
    const companies = (await this.companies(tx, search)).map((company) => company.id);
    if (companies.length === 0) return [];
    const seated = await tx
      .select({ userId: projectMembers.userId, organisationId: participants.organisationId })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      .innerJoin(users, eq(users.id, projectMembers.userId))
      .where(
        and(
          eq(projectMembers.projectId, search.projectId),
          inArray(participants.id, companies),
          isNull(projectMembers.deletedAt),
          isNull(users.deletedAt),
          isNotNull(users.identityId),
        ),
      )
      .orderBy(projectMembers.userId);
    const found: Candidate[] = [];
    for (const { userId, organisationId } of seated) {
      const seat = await this.participations.loadParticipation(
        tx,
        search.tenantId,
        userId,
        search.projectId,
      );
      const principal = seat === null ? null : principalFor(seat)?.principal;
      if (
        principal &&
        principal.suspended !== true &&
        this.may({ principal, projectId: search.projectId }, permission) &&
        recordsAnOutcome(step, (outcome) =>
          this.may({ principal, projectId: search.projectId }, outcome as Permission),
        )
      ) {
        found.push({ userId, organisationId });
      }
    }
    return found;
  }
}
