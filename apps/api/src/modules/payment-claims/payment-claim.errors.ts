import {
  PAYMENT_CLAIM_PROBLEM_CODES,
  type PaymentClaimProblemCode,
  PROBLEM_CODES,
  type ProblemCode,
} from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

const refuse = (
  code: ProblemCode | PaymentClaimProblemCode,
  status: number,
  message: string,
  cause?: Error,
) => new DomainError(code, status, message, cause === undefined ? undefined : { cause });

export const claimNotFound = () => refuse(PROBLEM_CODES.notFound, 404, 'Claim not found.');
export const claimForbidden = () => refuse(PROBLEM_CODES.forbidden, 403, 'You may not do this.');
export const claimStepNotAllowed = () =>
  refuse(
    PAYMENT_CLAIM_PROBLEM_CODES.paymentClaimStepNotAllowed,
    422,
    'This step cannot be taken on the claim as it stands.',
  );
export const claimDetailMissing = (field: 'note' | 'dueOn' | 'paidOn') =>
  refuse(PAYMENT_CLAIM_PROBLEM_CODES.paymentClaimDetailMissing, 422, `This step needs ${field}.`);
export const claimHasNoEngineer = () =>
  refuse(
    PAYMENT_CLAIM_PROBLEM_CODES.paymentClaimNoEngineer,
    422,
    'The contract names no engineer to review the claim.',
  );
export const claimContractInvalid = () =>
  refuse(
    PAYMENT_CLAIM_PROBLEM_CODES.paymentClaimContractInvalid,
    422,
    'A claim is raised under a main contract of which your company is the contractor.',
  );
export const claimNumberTaken = () =>
  refuse(
    PAYMENT_CLAIM_PROBLEM_CODES.paymentClaimNumberTaken,
    422,
    'The contract already has a claim of this number.',
  );
export const claimAmountNotEntered = () =>
  refuse(PROBLEM_CODES.notFound, 404, 'No amount has been entered.');

/**
 * A failure of the amount's statement, without the statement: the driver's error holds its
 * parameters, the amount among them, and an error is logged.
 */
export const redactedAmountError = (error: unknown): Error => {
  const code = (error as { code?: unknown }).code;
  return new Error(
    `The claim amount could not be stored (${typeof code === 'string' ? code : 'unknown'}).`,
  );
};
