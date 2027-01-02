/** Rows to responses. The one place a price leaves, and it leaves only with `priced` (PU-5). */
import type {
  OrderDetail,
  OrderSummary,
  RequisitionDetail,
  RequisitionSummary,
  Supplier,
} from './purchasing.contract.js';
import type { OrderRepository, OrderRow } from './order.repository.js';
import type { RequisitionRepository, RequisitionRow } from './requisition.repository.js';
import { lineMaterial, orderMaterial } from './purchasing.rules.js';
import { arrived, quantityText, receiptProgress } from './receipt.rules.js';
import type { Receipts } from './receipts.js';
import type { SupplierRow } from './supplier.repository.js';

type RequisitionLines = Awaited<ReturnType<RequisitionRepository['lines']>>;
/** The buying company's material submittals: id to approved or not. */
export type Approvals = ReadonlyMap<string, boolean>;
type OrderReceipts = Awaited<ReturnType<Receipts['of']>>;
type OrderLines = Awaited<ReturnType<OrderRepository['lines']>>;

const instant = (value: Date | null): string | null => value?.toISOString() ?? null;

export const toSupplier = (row: SupplierRow): Supplier => ({
  id: row.id,
  name: row.name,
  tradeLicenceNumber: row.tradeLicenceNumber,
  licenceExpiresOn: row.licenceExpiresOn,
  taxNumber: row.taxNumber,
  status: row.status as Supplier['status'],
  rowVersion: row.rowVersion,
});

const approvalOf = (row: RequisitionRow | OrderRow) => ({
  createdBy: row.createdBy,
  preparedBy: row.preparedBy,
  submittedBy: row.submittedBy,
  approvedBy: row.approvedBy,
  approvedAt: instant(row.approvedAt),
  decisionNote: row.decisionNote,
  rowVersion: row.rowVersion,
});

export const toRequisition = (row: RequisitionRow): RequisitionSummary => ({
  id: row.id,
  ref: row.ref,
  neededBy: row.neededBy,
  purpose: row.purpose,
  status: row.status as RequisitionSummary['status'],
  ...approvalOf(row),
});

export const toRequisitionDetail = (
  row: RequisitionRow,
  lines: RequisitionLines,
): RequisitionDetail => ({
  ...toRequisition(row),
  lines: lines.map(({ id, lineNo, description, unit, quantity, ordered }) => ({
    id,
    lineNo,
    description,
    unit,
    quantity,
    ordered,
  })),
});

export const toOrder = (
  row: OrderRow,
  lines: Parameters<typeof orderMaterial>[0],
  approvals: Approvals,
): OrderSummary => ({
  id: row.id,
  ref: row.ref,
  supplierId: row.supplierId,
  currency: row.currency,
  paymentTerms: row.paymentTerms,
  deliveryDate: row.deliveryDate,
  deliveryPlace: row.deliveryPlace,
  supplierCondition: row.supplierCondition,
  status: row.status as OrderSummary['status'],
  issuedAt: instant(row.issuedAt),
  materialApproval: orderMaterial(lines, approvals),
  ...approvalOf(row),
});

const waiverOf = ({ waivedBy, waivedAt, waiverReason }: OrderLines[number]) =>
  waivedBy === null || waivedAt === null || waiverReason === null
    ? null
    : { by: waivedBy, at: waivedAt.toISOString(), reason: waiverReason };

export const toOrderDetail = (
  row: OrderRow,
  lines: OrderLines,
  {
    priced,
    approvals,
    receipts,
  }: {
    readonly priced: boolean;
    readonly approvals: Approvals;
    readonly receipts: OrderReceipts;
  },
): OrderDetail => {
  const counted = lines.map((line) => ({
    ...line,
    ...arrived(
      receipts.flatMap(({ lineNo, delivered }) =>
        lineNo === line.lineNo && delivered !== undefined ? [delivered] : [],
      ),
    ),
  }));
  return {
    ...toOrder(row, lines, approvals),
    ...(priced ? { totalMinor: lines.reduce((sum, line) => sum + line.amountMinor, 0) } : {}),
    receipt: receiptProgress(counted),
    receipts: receipts.map(({ lineNo, deliveryLineId, delivered }) => ({
      lineNo,
      deliveryLineId,
      deliveryRef: delivered?.deliveryRef ?? null,
      quantity: delivered?.receivedQty?.toFixed(3) ?? null,
    })),
    lines: counted.map((line) => ({
      lineNo: line.lineNo,
      requisitionLineId: line.requisitionLineId,
      description: line.description,
      unit: line.unit,
      quantity: line.quantity,
      submittalId: line.submittalId,
      material: lineMaterial(line, approvals),
      waiver: waiverOf(line),
      receivedQuantity: quantityText(line.received),
      acceptedQuantity: quantityText(line.accepted),
      ...(priced ? { unitPriceMinor: line.unitPriceMinor, amountMinor: line.amountMinor } : {}),
    })),
  };
};
