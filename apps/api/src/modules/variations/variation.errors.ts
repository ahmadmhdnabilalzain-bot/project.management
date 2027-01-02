/** The refusals of the module. None carries an amount, nor says whether one was entered. */
import {
  CONTRACT_PROBLEM_CODES,
  PROBLEM_CODES,
  type ProblemCode,
  type ContractProblemCode,
  VARIATION_PROBLEM_CODES,
  type VariationProblemCode,
} from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

type Code = ProblemCode | ContractProblemCode | VariationProblemCode;

const refuse = (code: Code, status: number, message: string) =>
  new DomainError(code, status, message);

export const variationNotFound = () => refuse(PROBLEM_CODES.notFound, 404, 'Variation not found.');
export const variationForbidden = () =>
  refuse(PROBLEM_CODES.forbidden, 403, 'You may not do this.');
/** A consultant reads no price, so does not end a priced proposal (L-086). */
export const rejectionIsTheOwners = () =>
  refuse(
    PROBLEM_CODES.forbidden,
    403,
    'Only the owner rejects a priced variation. Send it back to the contractor, or pass it on.',
  );
export const staleVariation = () =>
  refuse(PROBLEM_CODES.staleVersion, 409, 'It has changed. Read it again and retry.');
export const unknownLocation = () =>
  refuse(
    PROBLEM_CODES.referenceInvalid,
    422,
    'The value of "locationNodeId" does not name a record you can use.',
  );
export const variationNotEditable = () =>
  refuse(
    VARIATION_PROBLEM_CODES.variationNotEditable,
    422,
    'A submitted or withdrawn variation is no longer changed.',
  );
export const variationAlreadyDecided = () =>
  refuse(
    VARIATION_PROBLEM_CODES.variationAlreadyDecided,
    422,
    'The variation no longer allows this step.',
  );
export const proposalIncomplete = () =>
  refuse(
    VARIATION_PROBLEM_CODES.proposalIncomplete,
    422,
    'With cost, give the quotation and how it was valued. Without cost, say what it does to the programme.',
  );
export const contractKindNotSupported = () =>
  refuse(
    VARIATION_PROBLEM_CODES.variationContractKindNotSupported,
    422,
    'A variation is raised under a main contract.',
  );
export const notASubcontract = () =>
  refuse(
    VARIATION_PROBLEM_CODES.variationContractKindNotSupported,
    422,
    'This is recorded under a subcontract.',
  );
export const delayEventRequired = () =>
  refuse(
    VARIATION_PROBLEM_CODES.subcontractDelayEventRequired,
    422,
    'A change that takes time needs its delay on record first, and delays cannot be recorded yet.',
  );
export const titleNeeded = () =>
  refuse(PROBLEM_CODES.validationFailed, 422, 'Give a title in English or in Arabic.');
/**
 * `ownerApprovalAlways: false` will let the consultant sign an approval within the authority the
 * employer delegates, on the employer's rule and without the amount in any answer. A variation
 * cannot be signed yet, so nothing is delegated.
 */
export const delegationUnavailable = () =>
  refuse(
    VARIATION_PROBLEM_CODES.approvalDelegationUnavailable,
    422,
    'Approval cannot be delegated until a variation can be signed. The owner approves each one.',
  );
export const noVariationReviewer = () =>
  refuse(
    VARIATION_PROBLEM_CODES.variationReviewerMissing,
    422,
    'Nobody who can sign in may take the next step. Seat the reviewer on the contract first.',
  );
/** The same answer whether or not a price exists. */
export const priceNotShown = () =>
  refuse(
    CONTRACT_PROBLEM_CODES.contractValueNotShown,
    403,
    'Prices under this contract are not shown to you or your company.',
  );
export const priceNotEntered = () =>
  refuse(PROBLEM_CODES.notFound, 404, 'No price has been entered.');
export const policyNotEntered = () =>
  refuse(PROBLEM_CODES.notFound, 404, 'No approval policy has been set for this contract.');

/**
 * A failure of a statement that carried a figure, without the statement: the driver's error holds
 * its parameters, and an error is logged.
 */
export const redactedMoneyError = (error: unknown): Error => {
  const code = (error as { cause?: { code?: unknown }; code?: unknown }).cause?.code;
  return new Error(
    `A variation figure could not be stored (${typeof code === 'string' ? code : 'unknown'}).`,
  );
};
