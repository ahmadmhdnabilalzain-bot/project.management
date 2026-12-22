import { type DecideOptions, decide, type Principal } from '@pm/policy';
import { and, eq, inArray, isNull, ne } from 'drizzle-orm';
import { participants } from '../database/schema/participants.js';
import { projects } from '../database/schema/projects.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';

/** Why a caller may not administer a project's stage; goes to the log, never to the caller. */
export type StageRefusal =
  | 'NO_PERMISSION'
  | 'NOT_THE_DEVELOPER_SIDE'
  | 'NOT_THE_HOST_CONSULTANT'
  | 'HOST_NOT_ACTIVE'
  | 'DEVELOPER_SIDE_APPOINTED';

export interface StageAuthorityQuestion {
  readonly principal: Principal;
  readonly projectId: string;
  /**
   * True when the answer guards a write: the host and the project are locked until the
   * transaction ends, so neither can change between the answer and the write.
   */
  readonly lock: boolean;
}

/**
 * The client's side of a project. The developer class also holds the cost consultant, which may
 * not move a stage and so does not count. The party ceiling says the same; the type is checked
 * again because a built-in role of the host's own company stands outside the ceilings.
 */
const DEVELOPER_SIDE: readonly string[] = ['developer', 'pmc'];
const HOST_CONSULTANT_ROLE = 'lead_consultant_design_manager';

/**
 * Who may open a stage and mark early works (tender design section 2.1): the developer side by
 * its permission, and a consultant only as the lead consultant that hosts a project with no
 * developer side on it (L-043). Returns undefined when allowed. The one answer for the commands
 * and for what the stage view offers.
 */
export async function refuseStageAdmin(
  tx: TenantTransaction,
  { principal, projectId, lock }: StageAuthorityQuestion,
  options: DecideOptions,
): Promise<StageRefusal | undefined> {
  const resource = { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
  const decision = decide({ principal, permission: 'project_stage:admin', resource, options });
  if (decision.effect !== 'allow') return 'NO_PERMISSION';
  if (principal.partyType === 'developer') {
    const isClientSide = DEVELOPER_SIDE.includes(principal.partyTypeId ?? '');
    return isClientSide ? undefined : 'NOT_THE_DEVELOPER_SIDE';
  }
  return refuseConsultant(tx, { principal, projectId, lock });
}

async function refuseConsultant(
  tx: TenantTransaction,
  { principal, projectId, lock }: StageAuthorityQuestion,
): Promise<StageRefusal | undefined> {
  const holdsRole = principal.assignments.some(
    ({ roleId, scope }) =>
      roleId === HOST_CONSULTANT_ROLE &&
      (scope.level === 'tenant' || scope.projectId === projectId),
  );
  if (principal.partyTypeId !== 'lead_consultant' || !holdsRole) return 'NOT_THE_HOST_CONSULTANT';

  const onProject = and(
    eq(participants.tenantId, principal.tenantId),
    eq(participants.projectId, projectId),
    isNull(participants.deletedAt),
  );
  // The host row before the project row, the order an appointment's acceptance locks them in.
  const hostQuery = tx
    .select({
      organisationId: participants.organisationId,
      partyType: participants.partyType,
      status: participants.status,
    })
    .from(participants)
    .where(and(onProject, eq(participants.isHost, true)));
  const [host] = await (lock ? hostQuery.for('share') : hostQuery);
  if (host?.partyType !== 'lead_consultant' || host.organisationId !== principal.orgId) {
    return 'NOT_THE_HOST_CONSULTANT';
  }
  if (host.status !== 'active') return 'HOST_NOT_ACTIVE';

  if (lock) {
    // FOR UPDATE, not the weaker lock of a stage move: a new appointment holds a key-share lock
    // on the project until it commits, so this waits for it and the read below then sees it.
    await tx
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.tenantId, principal.tenantId), eq(projects.id, projectId)))
      .for('update');
  }
  const [developerSide] = await tx
    .select({ id: participants.id })
    .from(participants)
    .where(
      and(
        onProject,
        inArray(participants.partyType, [...DEVELOPER_SIDE]),
        eq(participants.accessMode, 'user'),
        ne(participants.status, 'removed'),
      ),
    )
    .limit(1);
  return developerSide === undefined ? undefined : 'DEVELOPER_SIDE_APPOINTED';
}
