import { MAX_LINE_AMOUNT_MINOR } from './vocabulary.js';
/**
 * The life of a requisition and of an order, as data (design section 4). Pure: the services ask,
 * the database constraints are the last word.
 */
import type {
  LineMaterial,
  OrderMaterial,
  OrderStatus,
  RequisitionStatus,
  SupplierStatus,
} from './vocabulary.js';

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

/** PU-4: whoever approves never wrote any of it and never sent it for approval. */
export function isSecondPerson(userId: string, authoredBy: readonly string[]): boolean {
  return !authoredBy.includes(userId);
}

export interface SupplierStanding {
  readonly status: SupplierStatus;
  /** `YYYY-MM-DD`, or null when the company recorded none. */
  readonly licenceExpiresOn: string | null;
}

export type SupplierRefusal =
  'not_approved' | 'suspended' | 'licence_expired' | 'condition_missing';

/** R-21: why this supplier gets no order issued on `today` (`YYYY-MM-DD`), or null. */
export function supplierRefusal(
  supplier: SupplierStanding,
  condition: string | null,
  today: string,
): SupplierRefusal | null {
  if (supplier.status === 'proposed' || supplier.status === 'ended') return 'not_approved';
  if (supplier.status === 'suspended') return 'suspended';
  if (supplier.licenceExpiresOn !== null && supplier.licenceExpiresOn < today) {
    return 'licence_expired';
  }
  if (supplier.status === 'conditional' && condition === null) return 'condition_missing';
  return null;
}

export interface MaterialGate {
  readonly needsMaterialApproval: boolean;
  readonly submittalId: string | null;
}

/** `approvals` is the buying company's material submittals: id to approved or not. */
export function lineMaterial(
  line: MaterialGate,
  approvals: ReadonlyMap<string, boolean>,
): LineMaterial {
  if (!line.needsMaterialApproval) return 'waived';
  return line.submittalId !== null && approvals.get(line.submittalId) === true
    ? 'approved'
    : 'held';
}

export function orderMaterial(
  lines: readonly MaterialGate[],
  approvals: ReadonlyMap<string, boolean>,
): OrderMaterial {
  return lines.some((line) => lineMaterial(line, approvals) === 'held') ? 'held' : 'cleared';
}

/** Exact: the quantity has three decimals at most, so it is counted in thousandths. */
export function lineAmountAllowed(quantity: string, unitPriceMinor: number): boolean {
  const [whole = '0', fraction = ''] = quantity.split('.');
  const thousandths = BigInt(whole + fraction.padEnd(3, '0'));
  return thousandths * BigInt(unitPriceMinor) <= BigInt(MAX_LINE_AMOUNT_MINOR) * 1000n;
}
