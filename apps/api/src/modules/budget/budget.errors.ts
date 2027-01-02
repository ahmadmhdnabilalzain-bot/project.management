import {
  BUDGET_PROBLEM_CODES,
  type BudgetProblemCode,
  PROBLEM_CODES,
  type ProblemCode,
} from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

const refuse = (code: ProblemCode | BudgetProblemCode, status: number, message: string) =>
  new DomainError(code, status, message);

export const budgetNotFound = () => refuse(PROBLEM_CODES.notFound, 404, 'Not found.');
export const budgetForbidden = () => refuse(PROBLEM_CODES.forbidden, 403, 'You may not do this.');
export const budgetCodeTaken = () =>
  refuse(BUDGET_PROBLEM_CODES.budgetCodeTaken, 422, 'Your company already has this cost code.');
export const budgetCurrencyMismatch = () =>
  refuse(
    BUDGET_PROBLEM_CODES.budgetCurrencyMismatch,
    422,
    'The budget of your company is kept in another currency.',
  );
export const budgetContractInvalid = () =>
  refuse(
    BUDGET_PROBLEM_CODES.budgetContractInvalid,
    422,
    'A commitment is a contract on which your company is the employer.',
  );
export const budgetFull = () =>
  refuse(BUDGET_PROBLEM_CODES.budgetFull, 422, 'The budget holds as many cost codes as it may.');

/**
 * A failure of a statement that carries an amount, without the statement: the driver's error holds
 * its parameters, and an error is logged.
 */
export const redactedBudgetError = (error: unknown): Error => {
  const code = (error as { code?: unknown }).code;
  return new Error(
    `The budget could not be stored (${typeof code === 'string' ? code : 'unknown'}).`,
  );
};
