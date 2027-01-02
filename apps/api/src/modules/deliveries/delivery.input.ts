/** What a request may name: checked before a delivery is written. */
import type { CreateDeliveryRequest } from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ApprovedMaterialSource } from '../../platform/materials/approved-materials.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import { projectNodes } from '../../platform/project-tree/names.js';
import type { DeliveryCaller } from './delivery.access.js';
import { deliveryReferenceInvalid } from './delivery.errors.js';
import type { DeliveryRepository } from './delivery.repository.js';

export interface InputDependencies {
  readonly repository: Pick<DeliveryRepository, 'recordOnlyHolders'>;
  readonly materials: Pick<ApprovedMaterialSource, 'pickable'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
}

/** What is named must be the caller's to name, and no text may carry a price. Answers the holder. */
export async function assertInput(
  deps: InputDependencies,
  tx: TenantTransaction,
  caller: DeliveryCaller,
  input: CreateDeliveryRequest,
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
  const named = lines.flatMap((line) => line.materialSubmittalId ?? []);
  if (named.length > 0) {
    const pickable = new Set(
      (await deps.materials.pickable(tx, caller.principal, caller.projectId)).map(({ id }) => id),
    );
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
