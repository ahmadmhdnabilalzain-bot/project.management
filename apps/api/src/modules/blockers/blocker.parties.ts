import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { proxyRequired, referenceInvalid } from './blocker.errors.js';
import type { BlockerViewer, RaiseBlocker } from './blocker.model.js';
import type { BlockerRepository, ProjectMember } from './blocker.repository.js';
import { blockingAppointment } from './blocker.rules.js';

export interface Parties {
  readonly blocking: ProjectMember;
  readonly proxyOrgId: string | null;
}

/**
 * Both organisations take part in the project. A record-only blocking organisation has nobody to
 * act, so a main contractor is recorded as its proxy.
 */
export async function partiesOf(
  repository: BlockerRepository,
  tx: TenantTransaction,
  { principal, projectId }: BlockerViewer,
  { blockedOrgId, blockingOrgId }: Pick<RaiseBlocker, 'blockedOrgId'> & { blockingOrgId: string },
): Promise<Parties> {
  const members = await repository.members(tx, projectId, [blockedOrgId, blockingOrgId]);
  if (!members.some((member) => member.organisationId === blockedOrgId)) {
    throw referenceInvalid('blockedOrgId');
  }
  const at = { projectId, raiserOrgId: principal.orgId };
  return blockingSideOf(repository, tx, at, members, blockingOrgId);
}

/** The blocking organisation among `members`, and who acts for it. */
export async function blockingSideOf(
  repository: BlockerRepository,
  tx: TenantTransaction,
  { projectId, raiserOrgId }: { readonly projectId: string; readonly raiserOrgId: string },
  members: readonly ProjectMember[],
  blockingOrgId: string,
): Promise<Parties> {
  const blocking = blockingAppointment(members, blockingOrgId);
  if (blocking === undefined) throw referenceInvalid('blockingOrgId');
  if (blocking.hasLogin) return { blocking: blocking.member, proxyOrgId: null };
  const proxyOrgId = await repository.actingMainContractor(tx, projectId, raiserOrgId);
  if (proxyOrgId === null || proxyOrgId === blockingOrgId) throw proxyRequired();
  return { blocking: blocking.member, proxyOrgId };
}
