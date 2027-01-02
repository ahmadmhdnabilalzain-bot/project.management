import {
  PROBLEM_CODES,
  type ProblemCode,
  RISK_PROBLEM_CODES,
  type RiskProblemCode,
} from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

const refuse = (code: ProblemCode | RiskProblemCode, status: number, message: string) =>
  new DomainError(code, status, message);

export const riskNotFound = () => refuse(PROBLEM_CODES.notFound, 404, 'Risk not found.');
export const riskForbidden = () => refuse(PROBLEM_CODES.forbidden, 403, 'You may not do this.');
export const riskCostNotEntered = () =>
  refuse(PROBLEM_CODES.notFound, 404, 'No cost has been entered.');
export const riskClosed = () =>
  refuse(RISK_PROBLEM_CODES.riskClosed, 422, 'The risk is closed. Open it again to change it.');
export const riskStateUnchanged = () =>
  refuse(RISK_PROBLEM_CODES.riskStateUnchanged, 422, 'The risk is already in that state.');
export const riskShareCompanyInvalid = () =>
  refuse(
    RISK_PROBLEM_CODES.riskShareCompanyInvalid,
    422,
    'A risk is shared with another company that takes part in the project.',
  );

/**
 * A failure of a cost statement, without the statement: the driver's error holds its parameters,
 * the amounts among them, and an error is logged.
 */
export const redactedCostError = (error: unknown): Error => {
  const code = (error as { code?: unknown }).code;
  return new Error(
    `The risk cost could not be stored (${typeof code === 'string' ? code : 'unknown'}).`,
  );
};
