/** The issued requirements an offer is compared with. */
import type { RequirementBody } from '@pm/contracts';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import {
  bodyOf,
  revisionsOf,
  type StoredRevision,
  type StoredSystem,
} from '../../requirements/requirement.repository.js';

export interface IssuedRequirements {
  readonly system: StoredSystem;
  readonly revision: StoredRevision;
  readonly body: RequirementBody;
}

/** The pinned revision, else the one in force. Null when the system has none. */
export async function requirementsOf(
  tx: TenantTransaction,
  projectId: string,
  systemId: string,
  pinnedId: string | null,
): Promise<IssuedRequirements | null> {
  const revisions = await revisionsOf(tx, projectId, systemId);
  const found =
    pinnedId === null
      ? revisions.at(-1)
      : revisions.find(({ revision }) => revision.id === pinnedId);
  if (found === undefined) return null;
  return { ...found, body: await bodyOf(tx, found.revision) };
}
