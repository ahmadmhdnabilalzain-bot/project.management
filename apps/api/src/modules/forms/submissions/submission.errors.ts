import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** One wording for "no such form" and "not one of your company's". */
export const submissionNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

export const notAllowed = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not allowed to do this with this form.');

export const badReference = (what: string): DomainError =>
  new DomainError(PROBLEM_CODES.referenceInvalid, 422, `The ${what} cannot be used here.`);

export const locked = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.formSubmissionLocked,
    422,
    'This form has been submitted and no longer changes.',
  );

export const notSubmitted = (): DomainError =>
  new DomainError(PROBLEM_CODES.recordStateInvalid, 422, 'Only a submitted form can be corrected.');

export const notCorrecting = (): DomainError =>
  new DomainError(PROBLEM_CODES.recordStateInvalid, 422, 'This form has no open correction.');

export const versionRetired = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.formVersionRetired,
    422,
    'This version of the form is no longer in use.',
  );

export const versionRevoked = (): DomainError =>
  new DomainError(PROBLEM_CODES.formVersionRevoked, 422, 'This version of the form is revoked.');

export const signatureNeeded = (): DomainError =>
  new DomainError(PROBLEM_CODES.signatureRequired, 422, 'This form is submitted with a signature.');

/** The engine's codes, never the words the person typed. */
export const answersRefused = (
  issues: readonly { readonly path: readonly (string | number)[]; readonly code: string }[],
): DomainError =>
  new DomainError(PROBLEM_CODES.validationFailed, 400, 'Some answers are not accepted.', {
    fieldErrors: issues.map((issue) => ({ path: issue.path.join('.'), message: issue.code })),
  });
