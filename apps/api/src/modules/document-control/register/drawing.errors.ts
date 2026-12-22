import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** 404 for a missing row and for one the caller may not see or act on: the two look the same. */
export const notFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The record was not found.');

export const referenceInvalid = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'Choose one or more other companies that take part in this project.',
  );

export const revisionInUse = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.revisionInUse,
    422,
    'This drawing already has a revision in progress. Publish or withdraw it first.',
  );

export const revisionStateInvalid = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.revisionStateInvalid,
    422,
    'The revision cannot be moved that way from where it is now.',
  );
