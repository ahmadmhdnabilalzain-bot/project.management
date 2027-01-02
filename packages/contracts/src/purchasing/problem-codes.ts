/** Problem codes of purchasing. Each is `422`. */
export const PURCHASING_PROBLEM_CODES = {
  /** The step or the change is not allowed in the record's status. */
  purchaseStateInvalid: 'PURCHASE_STATE_INVALID',
  /** Whoever raised, changed or sent the record does not approve it. */
  purchaseSecondPersonRequired: 'PURCHASE_SECOND_PERSON_REQUIRED',
  /** More than the requisition line has left, or a line of a requisition that is not approved. */
  purchaseOrderExceedsRequisition: 'PURCHASE_ORDER_EXCEEDS_REQUISITION',
  /** The supplier is suspended, its licence has expired, or a condition is missing. */
  purchaseSupplierNotAllowed: 'PURCHASE_SUPPLIER_NOT_ALLOWED',
  /** A line has no approved material submittal and no waiver, so the order is not issued. */
  purchaseMaterialNotApproved: 'PURCHASE_MATERIAL_NOT_APPROVED',
  /** The delivery line has not arrived, is in another unit, or is already counted. */
  purchaseReceiptNotAllowed: 'PURCHASE_RECEIPT_NOT_ALLOWED',
} as const;

export type PurchasingProblemCode =
  (typeof PURCHASING_PROBLEM_CODES)[keyof typeof PURCHASING_PROBLEM_CODES];

export const PURCHASING_PROBLEM_STATUS: Readonly<Record<PurchasingProblemCode, number>> =
  Object.fromEntries(Object.values(PURCHASING_PROBLEM_CODES).map((code) => [code, 422])) as Record<
    PurchasingProblemCode,
    number
  >;
