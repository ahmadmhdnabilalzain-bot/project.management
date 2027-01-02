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

export const boqRevisionNotDraft = () =>
  refuse(BOQ_PROBLEM_CODES.boqRevisionNotDraft, 422, 'Only a draft is changed or sent.');
export const boqRevisionNotReturned = () =>
  refuse(BOQ_PROBLEM_CODES.boqRevisionNotReturned, 422, 'The last revision was not returned.');
export const boqEmpty = () => refuse(BOQ_PROBLEM_CODES.boqEmpty, 422, 'The bill has no items.');
export const boqNoReview = () =>
  refuse(BOQ_PROBLEM_CODES.boqNoReview, 422, 'Only a bill under a main contract is reviewed.');
export const boqNoReviewer = () =>
  refuse(BOQ_PROBLEM_CODES.boqNoReviewer, 422, 'Nobody can take a step of the review.');
export const boqCommentsOpen = () =>
  refuse(BOQ_PROBLEM_CODES.boqCommentsOpen, 422, 'Answer every comment first.');
export const boqCommentNotFound = () => refuse(PROBLEM_CODES.notFound, 404, 'Comment not found.');
export const boqRevisionNotSubmitted = () =>
  refuse(BOQ_PROBLEM_CODES.boqRevisionNotSubmitted, 422, 'The revision is not under review.');
export const boqCommentTurn = () =>
  refuse(BOQ_PROBLEM_CODES.boqCommentTurn, 422, 'The comment does not wait for this.');
export const boqAnswerHasAmount = () =>
  refuse(BOQ_PROBLEM_CODES.boqAnswerHasAmount, 422, 'Write no amount in this answer.');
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

export const boqSheetNotFound = () => refuse(PROBLEM_CODES.notFound, 404, 'Drawing not found.');
export const boqMeasurementNotFound = () =>
  refuse(PROBLEM_CODES.notFound, 404, 'Measurement not found.');
export const boqNoScale = () =>
  refuse(BOQ_PROBLEM_CODES.boqNoScale, 422, 'Set the scale of this page first.');
export const boqBadOutline = () =>
  refuse(BOQ_PROBLEM_CODES.boqBadOutline, 422, 'These points make no measurement.');
export const boqOffSheet = () =>
  refuse(BOQ_PROBLEM_CODES.boqOffSheet, 422, 'The page or a point is not on the sheet.');
export const boqUnitMismatch = () =>
  refuse(
    BOQ_PROBLEM_CODES.boqUnitMismatch,
    422,
    'The measurements do not add up to a quantity in the unit of the item.',
  );
export const boqSheetFull = () =>
  refuse(BOQ_PROBLEM_CODES.boqSheetFull, 422, 'The page holds as many measurements as it may.');
