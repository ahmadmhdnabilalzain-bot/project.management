import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { SUBMITTAL_ERROR_REASONS, SubmittalError } from '../submittals/submittal.errors.js';

export const notTheReviewer = () =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.notAllowed,
    'Only a reviewer of the step that is open now may draw or comment.',
  );

export const othersComment = () =>
  new SubmittalError(SUBMITTAL_ERROR_REASONS.notAllowed, 'Only its author changes a comment.');

export const notMarkable = () =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.referenceInvalid,
    'This file has no prepared copy to draw on. Only a PDF of the revision can be marked up.',
  );

export const tooManyComments = () =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.stateInvalid,
    'There are too many comments on this step. Delete some or join them.',
  );

export const deviationOnInternalStep = () =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.stateInvalid,
    'A departure from the specification is flagged by a reviewer, not on your own company’s check.',
  );

export const actionWithApproval = () =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.stateInvalid,
    'A comment asks for an action, so this cannot be approved without comments. Choose another code, or change the comment.',
  );

export const draftsChanged = () =>
  new DomainError(
    PROBLEM_CODES.reviewDraftsChanged,
    409,
    'The marks or comments of your company are not the ones you were shown. Read them again.',
  );

export const beyondLastPage = (pageCount: number) =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.referenceInvalid,
    `This file has ${String(pageCount)} pages: a mark cannot be placed beyond the last one.`,
  );
