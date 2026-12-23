/** Problem codes of the payment claim tracker. Each is `422` unless listed. */
export const PAYMENT_CLAIM_PROBLEM_CODES = {
  /** The step cannot be taken from this stage. */
  paymentClaimStepNotAllowed: 'PAYMENT_CLAIM_STEP_NOT_ALLOWED',
  /** A step that needs a note or a date was sent without it. */
  paymentClaimDetailMissing: 'PAYMENT_CLAIM_DETAIL_MISSING',
  /** The contract names nobody who holds the next step. */
  paymentClaimNoEngineer: 'PAYMENT_CLAIM_NO_ENGINEER',
  /** Not a main contract of which the caller is the contractor. */
  paymentClaimContractInvalid: 'PAYMENT_CLAIM_CONTRACT_INVALID',
  /** The contract already has a claim of this number. */
  paymentClaimNumberTaken: 'PAYMENT_CLAIM_NUMBER_TAKEN',
} as const;

export type PaymentClaimProblemCode =
  (typeof PAYMENT_CLAIM_PROBLEM_CODES)[keyof typeof PAYMENT_CLAIM_PROBLEM_CODES];

export const PAYMENT_CLAIM_PROBLEM_STATUS: Readonly<Record<PaymentClaimProblemCode, number>> =
  Object.fromEntries(
    Object.values(PAYMENT_CLAIM_PROBLEM_CODES).map((code) => [code, 422]),
  ) as Record<PaymentClaimProblemCode, number>;
