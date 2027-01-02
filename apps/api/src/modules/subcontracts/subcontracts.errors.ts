import {
  PROBLEM_CODES,
  type ProblemCode,
  SUBCONTRACTS_PROBLEM_CODES,
  type SubcontractsProblemCode,
} from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';
import { sqlStateOf } from '../../platform/database/pg-errors.js';

const refuse = (code: ProblemCode | SubcontractsProblemCode, status: number, message: string) =>
  new DomainError(code, status, message);

export const subcontractNotFound = () => refuse(PROBLEM_CODES.notFound, 404, 'Record not found.');
export const subcontractForbidden = () =>
  refuse(PROBLEM_CODES.forbidden, 403, 'You may not do this.');
export const notASubcontract = () =>
  refuse(SUBCONTRACTS_PROBLEM_CODES.notASubcontract, 422, 'The contract is not a subcontract.');
export const stepNotAllowed = () =>
  refuse(
    SUBCONTRACTS_PROBLEM_CODES.backChargeStepNotAllowed,
    422,
    'The back-charge is not in a state this step is taken from.',
  );
export const dateInvalid = () =>
  refuse(
    SUBCONTRACTS_PROBLEM_CODES.backChargeDateInvalid,
    422,
    'The date is before the step before it, or later than today.',
  );
export const agreedAboveCharged = () =>
  refuse(
    SUBCONTRACTS_PROBLEM_CODES.agreedAboveCharged,
    422,
    'The agreed amount is more than was charged.',
  );

/**
 * A failure of a statement that carried an amount, without the statement: the driver's error holds
 * its parameters, and an error is logged.
 */
export const redactedMoneyError = (error: unknown): Error =>
  new Error(`The record could not be stored (${sqlStateOf(error) ?? 'unknown'}).`);
