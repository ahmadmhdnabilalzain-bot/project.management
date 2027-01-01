import {
  PROBLEM_CODES,
  type ProblemCode,
  SECURITIES_PROBLEM_CODES,
  type SecuritiesProblemCode,
} from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

const refuse = (code: ProblemCode | SecuritiesProblemCode, status: number, message: string) =>
  new DomainError(code, status, message);

export const securityNotFound = () => refuse(PROBLEM_CODES.notFound, 404, 'Record not found.');
export const securityForbidden = () => refuse(PROBLEM_CODES.forbidden, 403, 'You may not do this.');
export const valueNotEntered = () =>
  refuse(PROBLEM_CODES.notFound, 404, 'No amount has been entered.');
export const securityEnded = () =>
  refuse(SECURITIES_PROBLEM_CODES.securityEnded, 422, 'The record is closed.');
export const extensionNotLater = () =>
  refuse(
    SECURITIES_PROBLEM_CODES.securityExtensionNotLater,
    422,
    'The new expiry is not later than the present one.',
  );

/**
 * A failure of an amount statement, without the statement: the driver's error holds its parameters,
 * the amounts among them, and an error is logged.
 */
export const redactedValueError = (error: unknown): Error => {
  const code = (error as { code?: unknown }).code;
  return new Error(
    `The amounts could not be stored (${typeof code === 'string' ? code : 'unknown'}).`,
  );
};
