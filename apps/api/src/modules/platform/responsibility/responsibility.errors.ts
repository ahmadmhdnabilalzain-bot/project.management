import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** A missing row and a hidden one answer alike, so each failure has one factory. */
export const rowNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

export const responsibilityForbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.');

export const responsibilityReferenceInvalid = (field: string): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    `The value of "${field}" does not name a record you can use.`,
  );

export const scopeTaken = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.responsibilityScopeTaken,
    422,
    'An active row already covers this scope and place.',
  );

export const rowRetired = (): DomainError =>
  new DomainError(PROBLEM_CODES.responsibilityRowRetired, 422, 'The row has been retired.');
