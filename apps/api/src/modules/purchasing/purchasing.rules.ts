/**
 * The life of a requisition and of an order, as data (design section 4). Pure: the services ask,
 * the database constraints are the last word.
 */
import type { OrderStatus, RequisitionStatus, SupplierStatus } from './vocabulary.js';

export const REQUISITION_STEPS = {
  submit: { from: ['draft'], to: 'submitted' },
  approve: { from: ['submitted'], to: 'approved' },
  return: { from: ['submitted'], to: 'draft' },
  cancel: { from: ['draft'], to: 'cancelled' },
} as const satisfies Record<string, Step<RequisitionStatus>>;
export type RequisitionStep = keyof typeof REQUISITION_STEPS;

export const ORDER_STEPS = {
  submit: { from: ['draft'], to: 'pending' },
  approve: { from: ['pending'], to: 'approved' },
  return: { from: ['pending', 'approved'], to: 'draft' },
  issue: { from: ['approved'], to: 'issued' },
  cancel: { from: ['draft', 'pending', 'approved', 'issued'], to: 'cancelled' },
} as const satisfies Record<string, Step<OrderStatus>>;
export type OrderStep = keyof typeof ORDER_STEPS;

interface Step<Status> {
  readonly from: readonly Status[];
  readonly to: Status;
}

/** `null`: the step cannot be taken from this status. */
export function nextStatus<Status>(step: Step<Status>, from: Status): Status | null {
  return step.from.includes(from) ? step.to : null;
}

export interface Authors {
  /** Who raised it. */
  readonly createdBy: string;
  /** Who last changed what it says. */
  readonly preparedBy: string;
  readonly submittedBy: string | null;
}

/** PU-4: whoever approves wrote none of it and did not send it for approval. */
export function isSecondPerson(userId: string, authors: Authors): boolean {
  return ![authors.createdBy, authors.preparedBy, authors.submittedBy].includes(userId);
}

export interface SupplierStanding {
  readonly status: SupplierStatus;
  /** `YYYY-MM-DD`, or null when the company recorded none. */
  readonly licenceExpiresOn: string | null;
}

export type SupplierRefusal = 'suspended' | 'licence_expired' | 'condition_missing';

/** R-21: why this supplier gets no order issued on `today` (`YYYY-MM-DD`), or null. */
export function supplierRefusal(
  supplier: SupplierStanding,
  condition: string | null,
  today: string,
): SupplierRefusal | null {
  if (supplier.status === 'suspended') return 'suspended';
  if (supplier.licenceExpiresOn !== null && supplier.licenceExpiresOn < today) {
    return 'licence_expired';
  }
  if (supplier.status === 'conditional' && condition === null) return 'condition_missing';
  return null;
}
