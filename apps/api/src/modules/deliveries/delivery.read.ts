/** One delivery as a caller reads it: its lines, their materials and their inspections. */
import type { Delivery } from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ApprovedMaterialSource } from '../../platform/materials/approved-materials.js';
import type { MaterialInspectionSource } from '../../platform/materials/material-inspections.js';
import { companyNames } from '../../platform/project-tree/names.js';
import { type DeliveryCaller, mayChange } from './delivery.access.js';
import type { DeliveryRepository, DeliveryRow } from './delivery.repository.js';
import { lineView, summaryOf } from './delivery.views.js';

export interface ViewDependencies {
  readonly repository: Pick<DeliveryRepository, 'lines'>;
  readonly materials: Pick<ApprovedMaterialSource, 'named'>;
  readonly inspections: Pick<MaterialInspectionSource, 'visible'>;
}

export async function deliveryView(
  deps: ViewDependencies,
  tx: TenantTransaction,
  caller: DeliveryCaller,
  row: DeliveryRow,
  today: string,
): Promise<Delivery> {
  const lines = await deps.repository.lines(tx, row.id);
  const nameOf = await companyNames(tx, [row.holderOrgId]);
  const counts = {
    lines: lines.length,
    unlinked: lines.filter((line) => line.materialSubmittalId === null).length,
  };
  const inspections = new Map<string, Delivery['lines'][number]['inspection']>();
  for (const line of lines) {
    if (line.inspectionId === null) continue;
    // Shown only to who may see the inspection itself.
    const fact = await deps.inspections.visible(
      tx,
      caller.principal,
      caller.projectId,
      line.inspectionId,
    );
    if (fact !== null) {
      inspections.set(line.id, { id: fact.id, ref: fact.ref, result: fact.result });
    }
  }
  const materials = new Map<string, Delivery['lines'][number]['material']>();
  for (const id of new Set(lines.flatMap((line) => line.materialSubmittalId ?? []))) {
    const { principal, projectId } = caller;
    // "Restricted" for a reader who may not see the linked submittal (DR-3).
    materials.set(id, { submittal: await deps.materials.named(tx, principal, projectId, id) });
  }
  return {
    ...summaryOf(row, nameOf(row.holderOrgId).nameEn, counts, today),
    wbsNodeId: row.wbsNodeId,
    deliveryNoteNo: row.deliveryNoteNo,
    poRef: row.poRef,
    cancelReason: row.cancelReason,
    lines: lines.map((line) => lineView(line, materials, inspections.get(line.id) ?? null)),
    rowVersion: row.rowVersion,
    canEdit: row.status === 'expected' && mayChange(caller, row.ownerOrgId),
    canInspect: row.status === 'received' && mayChange(caller, row.ownerOrgId),
  };
}
