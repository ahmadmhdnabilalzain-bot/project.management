/** Problem codes of subcontracts and back-charges. Each is `422`. */
export const SUBCONTRACTS_PROBLEM_CODES = {
  /** The back-charge is not in a state this step is taken from. */
  backChargeStepNotAllowed: 'BACK_CHARGE_STEP_NOT_ALLOWED',
  /** Terms and charges hang on a contract of the kind `subcontract` only. */
  notASubcontract: 'NOT_A_SUBCONTRACT',
  /** A date earlier than the step before it, or later than today. */
  backChargeDateInvalid: 'BACK_CHARGE_DATE_INVALID',
  /** More was agreed than was charged. */
  agreedAboveCharged: 'AGREED_ABOVE_CHARGED',
} as const;

export type SubcontractsProblemCode =
  (typeof SUBCONTRACTS_PROBLEM_CODES)[keyof typeof SUBCONTRACTS_PROBLEM_CODES];

export const SUBCONTRACTS_PROBLEM_STATUS: Readonly<Record<SubcontractsProblemCode, number>> =
  Object.fromEntries(
    Object.values(SUBCONTRACTS_PROBLEM_CODES).map((code) => [code, 422]),
  ) as Record<SubcontractsProblemCode, number>;
