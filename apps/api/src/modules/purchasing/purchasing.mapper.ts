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
import type { SupplierRow } from './supplier.repository.js';

type RequisitionLines = Awaited<ReturnType<RequisitionRepository['lines']>>;
type OrderLines = Awaited<ReturnType<OrderRepository['lines']>>;

const instant = (value: Date | null): string | null => value?.toISOString() ?? null;

export const toSupplier = (row: SupplierRow): Supplier => ({
  id: row.id,
  name: row.name,
  tradeLicenceNumber: row.tradeLicenceNumber,
  licenceExpiresOn: row.licenceExpiresOn,
  taxNumber: row.taxNumber,
  status: row.status as Supplier['status'],
  approvalNote: row.approvalNote,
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

export const toOrder = (row: OrderRow): OrderSummary => ({
  id: row.id,
  ref: row.ref,
  supplierId: row.supplierId,
  currency: row.currency,
  paymentTerms: row.paymentTerms,
  deliveryDate: row.deliveryDate,
  deliveryPlace: row.deliveryPlace,
  status: row.status as OrderSummary['status'],
  issuedAt: instant(row.issuedAt),
  materialApproval: 'not_checked',
  ...approvalOf(row),
});

export const toOrderDetail = (
  row: OrderRow,
  lines: OrderLines,
  { priced, supplierNote }: { readonly priced: boolean; readonly supplierNote: string | null },
): OrderDetail => ({
  ...toOrder(row),
  supplierNote,
  ...(priced ? { totalMinor: lines.reduce((sum, line) => sum + line.amountMinor, 0) } : {}),
  lines: lines.map((line) => ({
    lineNo: line.lineNo,
    requisitionLineId: line.requisitionLineId,
    description: line.description,
    unit: line.unit,
    quantity: line.quantity,
    ...(priced ? { unitPriceMinor: line.unitPriceMinor, amountMinor: line.amountMinor } : {}),
  })),
});
