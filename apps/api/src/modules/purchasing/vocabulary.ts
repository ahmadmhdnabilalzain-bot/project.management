/** The states and codes of purchasing (design `docs/design/purchasing.md` section 4). */

export const REQUISITION_STATUSES = ['draft', 'submitted', 'approved', 'cancelled'] as const;
export type RequisitionStatus = (typeof REQUISITION_STATUSES)[number];

export const ORDER_STATUSES = ['draft', 'pending', 'approved', 'issued', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const SUPPLIER_STATUSES = [
  'proposed',
  'approved',
  'conditional',
  'suspended',
  'ended',
] as const;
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
