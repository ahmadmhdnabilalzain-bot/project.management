/** Problem codes of the risk register. Each is `422` unless listed. */
export const RISK_PROBLEM_CODES = {
  /** The risk is closed: it is opened again before it changes. */
  riskClosed: 'RISK_CLOSED',
  /** The risk is already in the state that was asked for. */
  riskStateUnchanged: 'RISK_STATE_UNCHANGED',
  /** A company named for sharing does not take part in the project. */
  riskShareCompanyInvalid: 'RISK_SHARE_COMPANY_INVALID',
} as const;

export type RiskProblemCode = (typeof RISK_PROBLEM_CODES)[keyof typeof RISK_PROBLEM_CODES];

export const RISK_PROBLEM_STATUS: Readonly<Record<RiskProblemCode, number>> = Object.fromEntries(
  Object.values(RISK_PROBLEM_CODES).map((code) => [code, 422]),
) as Record<RiskProblemCode, number>;
