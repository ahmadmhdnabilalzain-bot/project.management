/** What a new permit request may name, for whoever raises one. */
import { PTW_LIMITS, type PermitChoices } from '@pm/contracts';
import { projectNodes } from '../../../platform/database/project-nodes.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { may, mayAnywhere } from '../hse.access.js';
import type { Caller } from './permit.read.js';

export async function permitChoices(
  tx: TenantTransaction,
  { principal, projectId }: Caller,
): Promise<PermitChoices> {
  const canCreate = mayAnywhere(principal, projectId, 'ptw:create');
  if (!canCreate) return { canCreate, locations: [], workPackages: [] };
  const nodes = await projectNodes(tx, projectId);
  // Only places the caller's area reaches, judged as the write judges them.
  const mayRaiseAt = (locationPath: string) =>
    may(principal, projectId, 'ptw:create', { ownerOrgId: principal.orgId, locationPath });
  const namable = (list: typeof nodes.locations) =>
    list.filter((one) => one.isNamable).slice(0, PTW_LIMITS.choices);
  return {
    canCreate,
    locations: namable(nodes.locations.filter((one) => mayRaiseAt(one.path))).map((x) => x.node),
    workPackages: namable(nodes.workPackages).map((one) => one.node),
  };
}
