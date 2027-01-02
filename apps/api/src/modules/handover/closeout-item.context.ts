/** What every operation on an item reads first: the companies, the viewer and the time. */
import type { Clock } from '../../platform/events/clock.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { DescribeContext } from './closeout-item.describe.js';
import type { ItemViewer } from './domain/item-rules.js';
import type { HandoverAccess, HandoverCaller } from './handover.access.js';
import { ProjectCompanies } from './handover.parties.js';
import { worksTakenOver } from './toc/toc.repository.js';

export async function itemContext(
  tx: TenantTransaction,
  caller: HandoverCaller,
  access: Pick<HandoverAccess, 'may'>,
  clock: Clock,
): Promise<DescribeContext> {
  const companies = await ProjectCompanies.of(tx, caller.projectId);
  const viewer: ItemViewer = {
    userId: caller.principal.userId,
    orgId: caller.principal.orgId,
    contractorSide: companies.isContractorSide(caller.principal.orgId),
    may: (permission, item) => access.may(caller, permission, item),
    worksTakenOver: await worksTakenOver(tx),
  };
  return { companies, viewer, now: clock.now() };
}
