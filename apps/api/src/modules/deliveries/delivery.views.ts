/** The shapes a screen reads and the rows a request becomes. No rule of who may do what. */
import {
  type Delivery,
  type DeliveryLineChange,
  type DeliveryLineInput,
  type DeliverySummary,
  OVER_DELIVERY_TOLERANCE,
  type PutDeliveryRequest,
} from '@pm/contracts';
import { deliveryReferenceInvalid } from './delivery.errors.js';
import type { DeliveryCaller } from './delivery.access.js';
import type { DeliveryLineRow, DeliveryRow } from './delivery.repository.js';

export function summaryOf(
  row: DeliveryRow,
  holderName: string,
  counts: { readonly lines: number; readonly unlinked: number } | undefined,
  today: string,
): DeliverySummary {
  return {
    id: row.id,
    ref: row.ref,
    supplierName: row.supplierName,
    holderOrgId: row.holderOrgId,
    holderName,
    expectedOn: row.expectedOn,
    receivedOn: row.receivedOn,
    status: row.status,
    late: row.status === 'expected' && row.expectedOn < today,
    lineCount: counts?.lines ?? 0,
    unlinkedCount: counts?.unlinked ?? 0,
  };
}

export const headerOf = (input: PutDeliveryRequest) => ({
  wbsNodeId: input.wbsNodeId,
  supplierName: input.supplierName,
  deliveryNoteNo: input.deliveryNoteNo ?? null,
  poRef: input.poRef ?? null,
  expectedOn: input.expectedOn,
});

/** The lines of a change, each kept link taken from the line of this delivery that carries it. */
export function keptLinks(
  lines: readonly DeliveryLineChange[],
  stored: readonly DeliveryLineRow[],
): DeliveryLineInput[] {
  const linkOf = new Map(stored.map((line) => [line.id, line.materialSubmittalId]));
  return lines.map(({ keepMaterialOf, ...line }) => {
    if (keepMaterialOf === undefined) return line;
    const link = linkOf.get(keepMaterialOf);
    if (link === undefined) throw deliveryReferenceInvalid('keepMaterialOf');
    return link === null ? line : { ...line, materialSubmittalId: link };
  });
}

export const linesOf = (
  { principal, projectId }: DeliveryCaller,
  deliveryId: string,
  lines: readonly DeliveryLineInput[],
) =>
  lines.map((line, n) => ({
    tenantId: principal.tenantId,
    projectId,
    deliveryId,
    lineNo: n + 1,
    description: line.description,
    uom: line.uom,
    expectedQty: line.expectedQty,
    materialSubmittalId: line.materialSubmittalId ?? null,
  }));

export function lineView(
  line: DeliveryLineRow,
  materials: ReadonlyMap<string, Delivery['lines'][number]['material']>,
  inspection: Delivery['lines'][number]['inspection'],
): Delivery['lines'][number] {
  const { receivedQty, expectedQty, materialSubmittalId } = line;
  return {
    id: line.id,
    lineNo: line.lineNo,
    description: line.description,
    uom: line.uom,
    expectedQty,
    receivedQty,
    overDelivered:
      receivedQty !== null && receivedQty > expectedQty * (1 + OVER_DELIVERY_TOLERANCE),
    batchNo: line.batchNo,
    state: line.state,
    inspection,
    material: materialSubmittalId === null ? null : (materials.get(materialSubmittalId) ?? null),
  };
}
