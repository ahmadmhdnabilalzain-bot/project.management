/** Problem codes of the pay run (design `docs/design/payroll.md` section 9). Each is `422`. */
export const PAYROLL_PROBLEM_CODES = {
  /** The run is not in a state that takes this step. */
  payRunStepNotAllowed: 'PAY_RUN_STEP_NOT_ALLOWED',
  /** Who worked out or submitted the run does not approve it. */
  payRunSecondPerson: 'PAY_RUN_SECOND_PERSON',
  /** A run with a blocked line is not submitted. */
  payRunHasBlockedLines: 'PAY_RUN_HAS_BLOCKED_LINES',
  /** No worker of the company has pay terms for the month. */
  payRunNobodyToPay: 'PAY_RUN_NOBODY_TO_PAY',
  /** The month holds more gate records than one calculation reads. */
  payRunTooManyRecords: 'PAY_RUN_TOO_MANY_RECORDS',
  /** A production installation takes no figure a professional has not checked. */
  payRulesUnverified: 'PAY_RULES_UNVERIFIED',
  /** Pay terms are only kept for a worker the company itself employs. */
  payProfileNotOwnWorker: 'PAY_PROFILE_NOT_OWN_WORKER',
} as const;

export type PayrollProblemCode = (typeof PAYROLL_PROBLEM_CODES)[keyof typeof PAYROLL_PROBLEM_CODES];

export const PAYROLL_PROBLEM_STATUS: Readonly<Record<PayrollProblemCode, 422>> = Object.fromEntries(
  Object.values(PAYROLL_PROBLEM_CODES).map((code) => [code, 422]),
) as Record<PayrollProblemCode, 422>;
