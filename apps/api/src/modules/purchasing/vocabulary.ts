/** The states and codes of purchasing (design `docs/design/purchasing.md` section 4). */

export const REQUISITION_STATUSES = [
  'draft',
  'submitted',
  'approved',
  'closed',
  'cancelled',
] as const;
export type RequisitionStatus = (typeof REQUISITION_STATUSES)[number];

export const ORDER_STATUSES = [
  'draft',
  'pending',
  'approved',
  'issued',
  'closed',
  'cancelled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** How a requisition came to be closed: only `ordered` opens again (design section 4). */
export const CLOSED_HOW = ['ordered', 'by_hand'] as const;
export type ClosedHow = (typeof CLOSED_HOW)[number];

export const SUPPLIER_STATUSES = ['proposed', 'approved', 'suspended', 'ended'] as const;
export type SupplierStatus = (typeof SUPPLIER_STATUSES)[number];

/** What stands between an order line and issue (PU-9). */
export const LINE_MATERIALS = ['approved', 'waived', 'held'] as const;
export type LineMaterial = (typeof LINE_MATERIALS)[number];

export const ORDER_MATERIALS = ['cleared', 'held'] as const;
export type OrderMaterial = (typeof ORDER_MATERIALS)[number];

/** One currency per order. Only dirhams in this release (PU-6). */
export const DEFAULT_CURRENCY = 'AED';

/** The most one order line comes to, in minor units. Totals of a whole order stay exact numbers. */
export const MAX_LINE_AMOUNT_MINOR = 10_000_000_000_000;
