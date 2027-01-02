import { PROBLEM_CODES, PURCHASING_PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError, type DomainProblemCode } from '../../platform/errors/domain-error.js';

/** Why a purchasing operation is refused: one reason, one problem code, status and sentence. */
const codes = PURCHASING_PROBLEM_CODES;
const rule = (code: DomainProblemCode, detail: string) => ({ code, status: 422, detail });

const PROBLEMS = {
  notFound: {
    code: PROBLEM_CODES.notFound satisfies ProblemCode,
    status: 404,
    detail: 'The requested resource was not found.',
  },
  staleVersion: {
    code: PROBLEM_CODES.staleVersion satisfies ProblemCode,
    status: 409,
    detail: 'The record changed since you read it. Read it again and retry.',
  },
  state: rule(codes.purchaseStateInvalid, 'The record is not in a status that allows this.'),
  secondPerson: rule(
    codes.purchaseSecondPersonRequired,
    'Someone who did not raise, change or send this record has to approve it.',
  ),
  requisitionExceeded: rule(
    codes.purchaseOrderExceedsRequisition,
    'A line takes more than its requisition line has left, or the requisition is not approved.',
  ),
  supplierNotApproved: rule(codes.purchaseSupplierNotAllowed, 'The supplier is not approved yet.'),
  supplierSuspended: rule(codes.purchaseSupplierNotAllowed, 'The supplier is suspended.'),
  supplierLicenceExpired: rule(
    codes.purchaseSupplierNotAllowed,
    "The supplier's trade licence has expired.",
  ),
  supplierConditionMissing: rule(
    codes.purchaseSupplierNotAllowed,
    'A conditional supplier needs a written condition on the order.',
  ),
  materialNotApproved: rule(
    codes.purchaseMaterialNotApproved,
    'A line has no approved material. Name an approved submittal, or have the approver waive it.',
  ),
  receiptNotArrived: rule(
    codes.purchaseReceiptNotAllowed,
    'That delivery line has not arrived, or the goods were refused.',
  ),
  receiptUnit: rule(
    codes.purchaseReceiptNotAllowed,
    'The delivery line and the order line are in different units.',
  ),
  receiptTwice: rule(codes.purchaseReceiptNotAllowed, 'That delivery line is already counted.'),
  received: rule(codes.purchaseStateInvalid, 'Goods were received against this order.'),
  reference: rule(
    PROBLEM_CODES.referenceInvalid,
    'A supplier, requisition line, material submittal or delivery line is not yours.',
  ),
};

export type PurchasingRefusal = keyof typeof PROBLEMS;

export class PurchasingError extends DomainError {
  constructor(
    readonly reason: PurchasingRefusal,
    options?: { readonly cause?: unknown },
  ) {
    const { code, status, detail } = PROBLEMS[reason];
    super(code, status, detail, options);
  }
}

/** The database is the last word on these rules; its constraint name says which one refused. */
const CONSTRAINT_REASONS: Readonly<Record<string, PurchasingRefusal>> = {
  purchase_step_allowed: 'state',
  purchase_content_frozen: 'state',
  purchase_order_line_approved: 'requisitionExceeded',
  purchase_order_line_within_requisition: 'requisitionExceeded',
  purchase_order_line_requisition_fk: 'reference',
  purchase_order_supplier_fk: 'reference',
  purchase_requisition_second_person: 'secondPerson',
  purchase_order_second_person: 'secondPerson',
  purchase_supplier_second_person: 'secondPerson',
  purchase_receipt_link_once_uq: 'receiptTwice',
  purchase_order_received: 'received',
};

export async function refusedAsPurchasingError<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    const { constraint } = ((error as { cause?: unknown }).cause ?? error) as {
      constraint?: unknown;
    };
    const reason = typeof constraint === 'string' ? CONSTRAINT_REASONS[constraint] : undefined;
    if (reason === undefined) throw error;
    throw new PurchasingError(reason, { cause: error });
  }
}
