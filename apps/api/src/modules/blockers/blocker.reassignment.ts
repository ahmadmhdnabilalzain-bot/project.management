import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { referenceInvalid, sourceAlreadyAssigned } from './blocker.errors.js';
import type { Blocker } from './blocker.model.js';
import { blockingSideOf } from './blocker.parties.js';
import type { BlockerRepository, SourceKey } from './blocker.repository.js';
import { causeOf, sourceLock } from './blocker.rules.js';
import type { BlockerVisibility } from './blocker.visibility.js';

/**
 * What a blocker says once it is handed to another company (design section 4). The company must be
 * active on the project and be neither the raiser, the blocked company nor the present holder.
 */
export async function reassignmentOf(
  repository: BlockerRepository,
  tx: TenantTransaction,
  visibility: BlockerVisibility,
  blocker: Blocker,
  blockingOrgId: string,
) {
  const { projectId, ownerOrgId, blockedOrgId } = blocker;
  if ([ownerOrgId, blockedOrgId, blocker.blockingOrgId].includes(blockingOrgId)) {
    throw referenceInvalid('blockingOrgId');
  }
  const members = await repository.members(tx, projectId, [blockingOrgId]);
  const active = members.filter((member) => member.status === 'active');
  const at = { projectId, raiserOrgId: ownerOrgId };
  const { blocking, proxyOrgId } = await blockingSideOf(repository, tx, at, active, blockingOrgId);
  await assertSourceFree(repository, tx, visibility, blocker, blockingOrgId);
  return { blockingOrgId, proxyOrgId, ...causeOf(blocking) };
}

/** One open blocker per source and company pair (design section 2.2), under the raise's lock. */
async function assertSourceFree(
  repository: BlockerRepository,
  tx: TenantTransaction,
  visibility: BlockerVisibility,
  blocker: Blocker,
  blockingOrgId: string,
): Promise<void> {
  const { projectId, sourceKind, sourceRefType, sourceRefId } = blocker;
  if (sourceRefType === null || sourceRefId === null) return;
  const key: SourceKey = {
    sourceKind,
    sourceRefType,
    sourceRefId,
    ownerOrgId: blocker.ownerOrgId,
    blockedOrgId: blocker.blockedOrgId,
    blockingOrgId,
  };
  await repository.lock(tx, sourceLock(projectId, key));
  if (!(await repository.sourceTaken(tx, projectId, key))) return;
  const found = await repository.findOpenBySource(tx, projectId, visibility, key);
  throw sourceAlreadyAssigned(found?.id);
}
