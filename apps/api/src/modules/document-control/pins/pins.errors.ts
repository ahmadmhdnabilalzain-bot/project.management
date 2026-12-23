import { DOCUMENT_CONTROL_PROBLEM_CODES, PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** The same answer for a record that does not exist and for one the caller may not read. */
export const recordUnknown = (): DomainError =>
  new DomainError(PROBLEM_CODES.referenceInvalid, 422, 'The record to pin was not found.');

export const pageUnknown = (): DomainError =>
  new DomainError(PROBLEM_CODES.referenceInvalid, 422, 'The sheet has no such page.');

export const mayNotPin = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'Your organisation may not change this pin.');

export const alreadyPinned = (cause: unknown): DomainError =>
  new DomainError(
    DOCUMENT_CONTROL_PROBLEM_CODES.pinAlreadyPlaced,
    422,
    'This record is already pinned on this drawing.',
    { cause },
  );

export const notCurrentRevision = (): DomainError =>
  new DomainError(
    DOCUMENT_CONTROL_PROBLEM_CODES.pinNotCurrentRevision,
    422,
    'A pin goes on the current published revision of the drawing.',
  );
