import { DOCUMENT_CONTROL_PROBLEM_CODES, PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** The same answer for a record that does not exist and for one the caller may not read. */
export const recordUnknown = (): DomainError =>
  new DomainError(PROBLEM_CODES.referenceInvalid, 422, 'The record to link was not found.');

export const mayNotLink = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'Your organisation may not change this link.');

export const alreadyLinked = (cause: unknown): DomainError =>
  new DomainError(
    DOCUMENT_CONTROL_PROBLEM_CODES.modelLinkAlreadyMade,
    422,
    'This element is already linked to this record.',
    { cause },
  );
