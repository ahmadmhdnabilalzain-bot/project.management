import type { Permission, Principal } from '@pm/policy';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { participants, projectMembers, users } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { principalFor, type ParticipationRepository } from '../../auth-session/index.js';
import { recordsAnOutcome, type StepDefinition } from '../../platform/workflow/index.js';
import { type InspectionAttributes, may } from './inspection.access.js';

const DECIDING: readonly Permission[] = ['wir:inspect'];

/** Who of the inspecting company could record a result, by the session's own rule (RULINGS §26). */
export class InspectionReviewers {
  constructor(
    private readonly participations: Pick<ParticipationRepository, 'loadParticipation'>,
  ) {}

  /** The consultant that inspects: the longest appointed lead consultant that signs in. */
  async consultant(tx: TenantTransaction, projectId: string): Promise<string | null> {
    const [row] = await tx
      .select({ organisationId: participants.organisationId })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.partyType, 'lead_consultant'),
          eq(participants.status, 'active'),
          eq(participants.accessMode, 'user'),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(participants.createdAt, participants.id)
      .limit(1);
    return row?.organisationId ?? null;
  }

  async inspectors(
    tx: TenantTransaction,
    search: {
      readonly tenantId: string;
      readonly projectId: string;
      readonly organisationId: string;
      readonly record: InspectionAttributes;
      /** The step asked about: only who could record one of its outcomes. */
      readonly step?: StepDefinition;
    },
  ): Promise<string[]> {
    const { tenantId, projectId, organisationId, record, step } = search;
    return this.seated(tx, { tenantId, projectId, organisationId }, (principal) => {
      const holds = (permission: string) =>
        may(principal, projectId, permission as Permission, record);
      return DECIDING.every(holds) && (step === undefined || recordsAnOutcome(step, holds));
    });
  }

  /** The users of a company on a project whose session would pass `qualifies`. */
  async seated(
    tx: TenantTransaction,
    {
      tenantId,
      projectId,
      organisationId,
    }: { readonly tenantId: string; readonly projectId: string; readonly organisationId: string },
    qualifies: (principal: Principal) => boolean,
  ): Promise<string[]> {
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
      if (principal && principal.suspended !== true && qualifies(principal)) found.push(userId);
    }
    return found;
  }
}
