import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

export const mayNotStamp = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You may not stamp this drawing.');

/** One answer for a stamp that is another company's, out of use, or not the person's to apply. */
export const stampNotYours = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.stampStateInvalid,
    422,
    'Choose a stamp of your company that is in use and that you are authorised to apply.',
  );

export const onlyCurrentRevision = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.revisionStateInvalid,
    422,
    'Only the current published revision of a drawing that stands takes a stamp.',
  );

export const placeTaken = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.stampPlaceTaken,
    422,
    'Something is drawn there, or the stamp would leave the sheet. Choose an empty place.',
  );

export const alreadyPlaced = (): DomainError =>
  new DomainError(PROBLEM_CODES.stampAlreadyPlaced, 409, 'This stamp already stands on this page.');

export const noMoreStamps = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.stampPlaceTaken,
    422,
    'Your company has placed as many stamps on this revision as a drawing takes.',
  );
