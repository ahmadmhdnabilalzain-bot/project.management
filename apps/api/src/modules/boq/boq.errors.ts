import {
  BOQ_PROBLEM_CODES,
  type BoqProblemCode,
  PROBLEM_CODES,
  type ProblemCode,
  type ProblemFieldError,
} from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

const refuse = (code: ProblemCode | BoqProblemCode, status: number, message: string) =>
  new DomainError(code, status, message);

export const boqNotFound = () => refuse(PROBLEM_CODES.notFound, 404, 'Bill not found.');
export const boqItemNotFound = () => refuse(PROBLEM_CODES.notFound, 404, 'Item not found.');
export const boqForbidden = () => refuse(PROBLEM_CODES.forbidden, 403, 'You may not do this.');
export const boqItemNoTaken = () =>
  refuse(BOQ_PROBLEM_CODES.boqItemNoTaken, 422, 'Another item has this number.');
export const boqFull = () =>
  refuse(BOQ_PROBLEM_CODES.boqFull, 422, 'The bill holds as many items as it may.');
export const boqKindMismatch = () =>
  refuse(
    BOQ_PROBLEM_CODES.boqKindMismatch,
    422,
    'A measured item takes a rate; a sum takes one amount and a quantity of one.',
  );
export const boqContractInvalid = () =>
  refuse(BOQ_PROBLEM_CODES.boqContractInvalid, 422, 'Your company is not a party to the contract.');

export const boqAmountTooLarge = () =>
  refuse(
    BOQ_PROBLEM_CODES.boqAmountTooLarge,
    422,
    'Quantity times rate is past the largest amount the product holds.',
  );

/** Each fault names a row, a column and a code; never the value of a cell. */
export const boqImportRefused = (fieldErrors: readonly ProblemFieldError[]) =>
  new DomainError(BOQ_PROBLEM_CODES.boqImportRefused, 422, 'The file was refused; see errors.', {
    fieldErrors,
  });

/**
 * A failure of a price statement, without the statement: the driver's error and its cause hold the
 * parameters, the prices among them, and an error is logged. A row that row security refuses is a
 * refusal of the caller, not a failure.
 */
export const redactedPriceError = (error: unknown): Error => {
  const { cause = error } = error as { cause?: unknown };
  const { code, message } = cause as { code?: unknown; message?: unknown };
  if (code === '42501' && String(message).includes('row-level security')) return boqForbidden();
  return new Error(`A price could not be stored (${typeof code === 'string' ? code : 'unknown'}).`);
};
