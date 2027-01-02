import type { PartyType, RoutingRules } from '@pm/contracts';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { organisations, participants } from '../../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { ReviewingParty } from '../submittal-reviewers.repository.js';
import { reviewRoutingRules as rules } from './routing-rule.schema.js';

/** The companies a discipline can be sent to. */
const CONSULTANTS = [
  'lead_consultant',
  'supervision_consultant',
  'mep_consultant',
  'design_subconsultant',
] as const satisfies readonly PartyType[];

const signsIn = and(
  eq(participants.status, 'active'),
  eq(participants.accessMode, 'user'),
  isNull(participants.deletedAt),
);

const consultant = sql`${participants.partyType} in ${CONSULTANTS}`;

export async function listRules(
  tx: TenantTransaction,
  projectId: string,
): Promise<RoutingRules['data']> {
  return tx
    .select({
      disciplineCode: rules.disciplineCode,
      consultantOrganisationId: participants.organisationId,
      consultantName: organisations.legalNameEn,
    })
    .from(rules)
    .innerJoin(participants, eq(participants.id, rules.consultantParticipantId))
    .innerJoin(organisations, eq(organisations.id, participants.organisationId))
    .where(and(eq(rules.projectId, projectId), rules.active))
    .orderBy(asc(rules.disciplineCode));
}

/** The appointment of a consultant who signs in, or null. */
export async function consultantAppointment(
  tx: TenantTransaction,
  projectId: string,
  organisationId: string,
): Promise<string | null> {
  const [found] = await tx
    .select({ id: participants.id })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.organisationId, organisationId),
        consultant,
        signsIn,
      ),
    )
    .orderBy(participants.createdAt, participants.id)
    .limit(1);
  return found?.id ?? null;
}

export async function setRule(
  tx: TenantTransaction,
  scope: { tenantId: string; projectId: string; userId: string },
  disciplineCode: string,
  consultantParticipantId: string,
): Promise<void> {
  const values = { consultantParticipantId, active: true, updatedBy: scope.userId };
  await tx
    .insert(rules)
    .values({
      ...values,
      tenantId: scope.tenantId,
      projectId: scope.projectId,
      disciplineCode,
      createdBy: scope.userId,
    })
    .onConflictDoUpdate({
      target: [rules.tenantId, rules.projectId, rules.disciplineCode],
      set: { ...values, updatedAt: sql`now()` },
    });
}

export async function removeRule(
  tx: TenantTransaction,
  scope: { projectId: string; userId: string },
  disciplineCode: string,
): Promise<void> {
  await tx
    .update(rules)
    .set({ active: false, updatedBy: scope.userId, updatedAt: sql`now()` })
    .where(and(eq(rules.projectId, scope.projectId), eq(rules.disciplineCode, disciplineCode)));
}

/**
 * Where the rules send a discipline: null without a rule. `party` is null when the rule names a
 * company that can no longer take it, which the caller must not answer by choosing another.
 */
export async function routedConsultant(
  tx: TenantTransaction,
  projectId: string,
  disciplineCode: string,
): Promise<{ readonly party: ReviewingParty | null } | null> {
  const [rule] = await tx
    .select({
      organisationId: participants.organisationId,
      name: organisations.legalNameEn,
      stillThere: sql<boolean>`${signsIn} and ${consultant}`,
    })
    .from(rules)
    .innerJoin(participants, eq(participants.id, rules.consultantParticipantId))
    .innerJoin(organisations, eq(organisations.id, participants.organisationId))
    .where(
      and(eq(rules.projectId, projectId), eq(rules.disciplineCode, disciplineCode), rules.active),
    );
  if (rule === undefined) return null;
  const { organisationId, name, stillThere } = rule;
  return { party: stillThere ? { organisationId, name } : null };
}
