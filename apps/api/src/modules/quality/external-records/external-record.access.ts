/** Who records what an outside body issued (design 04 §2.5, interim `wir:*` rights of §9.3). */
import type { ExternalRecordKind } from '@pm/contracts';
import { decide, type Permission, type Principal, stageAllows } from '@pm/policy';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { StageGateClosedError } from '../../../platform/authz/stage-gate-closed.error.js';
import { readProjectStage } from '../../../platform/authz/project-stage-reader.js';
import { participants } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { anywhereResource } from '../inspections/inspection.access.js';

type PartyType = (typeof participants.$inferSelect)['partyType'];

/** An authority certificate is the main contractor's to record (L-040, L-045). */
const RECORDERS: Record<ExternalRecordKind, readonly PartyType[]> = {
  authority_certificate: ['main_contractor'],
  lab_report: ['main_contractor', 'lead_consultant', 'supervision_consultant'],
  tpi_report: ['main_contractor', 'lead_consultant', 'supervision_consultant'],
  tpi_tag: ['main_contractor', 'lead_consultant', 'supervision_consultant'],
};

/** A record has no discipline or place of its own that would narrow a person's rights. */
const allows = (principal: Principal, projectId: string, permission: Permission) =>
  decide({ principal, permission, resource: anywhereResource(principal, projectId, permission) })
    .effect === 'allow';

/** The contractor writes with `wir:create`; a consultant holds no such right and inspects. */
const writes = (principal: Principal, projectId: string): boolean =>
  allows(principal, projectId, 'wir:create') || allows(principal, projectId, 'wir:inspect');

export async function mayRecord(
  tx: TenantTransaction,
  principal: Principal,
  projectId: string,
  kind: ExternalRecordKind,
): Promise<boolean> {
  if (!writes(principal, projectId)) return false;
  const rows = await tx
    .select({ id: participants.id })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.organisationId, principal.orgId),
        inArray(participants.partyType, [...RECORDERS[kind]]),
        eq(participants.status, 'active'),
        isNull(participants.deletedAt),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * The routes ask `wir:view`, a read the guard never holds against the project's stage, so a write
 * asks here: these records are written in the stages that take inspections.
 */
export async function assertStageTakesRecords(
  tx: TenantTransaction,
  { tenantId }: Principal,
  projectId: string,
): Promise<void> {
  const state = await readProjectStage(tx, { tenantId, projectId });
  if (state === undefined || !stageAllows('wir:create', state.stage, state.earlyWorks)) {
    throw new StageGateClosedError('wir', state?.stage ?? 'appointment');
  }
}
