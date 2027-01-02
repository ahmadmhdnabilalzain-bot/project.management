/** What a caller may name on a delivery, and the check that they named only that. */
import type { CreateDeliveryRequest, DeliveryChoices } from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { companyNames, projectNodes } from '../../platform/project-tree/names.js';
import { type DeliveryCaller, may } from './delivery.access.js';
import { deliveryReferenceInvalid } from './delivery.errors.js';
import type { DeliveryDependencies } from './delivery.service.js';

/** What the caller may name on a delivery; empty for a person who may not record one. */
export async function deliveryChoices(
  deps: Pick<DeliveryDependencies, 'materials' | 'repository'>,
  tx: TenantTransaction,
  caller: DeliveryCaller,
): Promise<DeliveryChoices> {
  const mayCreate = may(caller, 'delivery:create');
  if (!mayCreate && !may(caller, 'delivery:edit')) {
    return { mayCreate, workPackages: [], holders: [], materialSubmittals: [] };
  }
  const { workPackages } = await projectNodes(tx, caller.projectId);
  const holderIds = await deps.repository.recordOnlyHolders(
    tx,
    caller.projectId,
    caller.principal.orgId,
  );
  const nameOf = await companyNames(tx, holderIds);
  return {
    mayCreate,
    workPackages: workPackages.filter((one) => one.isNamable).map((one) => one.node),
    holders: holderIds.map((orgId) => ({ orgId, ...nameOf(orgId) })),
    materialSubmittals: (await deps.materials.pickable(tx, caller.principal, caller.projectId)).map(
      ({ id, ref, titleEn, titleAr }) => ({ id, ref, titleEn, titleAr }),
    ),
  };
}

/**
 * What is named must be the caller's to name, and no text may carry a price. Answers whose goods
 * the delivery holds.
 */
export async function checkedHolder(
  deps: Pick<DeliveryDependencies, 'materials' | 'moneyGuard' | 'repository'>,
  tx: TenantTransaction,
  caller: DeliveryCaller,
  input: CreateDeliveryRequest,
  /** Materials the delivery already names: they may stay, whatever their approval is now. */
  linked: ReadonlySet<string> = new Set(),
): Promise<string> {
  const { supplierName, deliveryNoteNo, poRef, holderOrgId, wbsNodeId, lines } = input;
  deps.moneyGuard.checkAll({
    supplierName,
    deliveryNoteNo,
    poRef,
    ...Object.fromEntries(
      lines.flatMap((line, n) => [
        [`lines.${n}.description`, line.description],
        [`lines.${n}.uom`, line.uom],
      ]),
    ),
  });
  const { workPackages } = await projectNodes(tx, caller.projectId);
  if (!workPackages.some((one) => one.isNamable && one.node.id === wbsNodeId)) {
    throw deliveryReferenceInvalid('wbsNodeId');
  }
  const named = lines
    .flatMap((line) => line.materialSubmittalId ?? [])
    .filter((id) => !linked.has(id));
  if (named.length > 0) {
    const offered = await deps.materials.pickable(tx, caller.principal, caller.projectId);
    const pickable = new Set(offered.map(({ id }) => id));
    if (!named.every((id) => pickable.has(id))) {
      throw deliveryReferenceInvalid('materialSubmittalId');
    }
  }
  if (holderOrgId === undefined || holderOrgId === caller.principal.orgId) {
    return caller.principal.orgId;
  }
  const onRecord = await deps.repository.recordOnlyHolders(
    tx,
    caller.projectId,
    caller.principal.orgId,
  );
  if (!onRecord.includes(holderOrgId)) throw deliveryReferenceInvalid('holderOrgId');
  return holderOrgId;
}
