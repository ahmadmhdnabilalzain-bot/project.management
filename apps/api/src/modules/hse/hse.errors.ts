/** The refusals every part of the module answers the same way. */
import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

/** A missing record and a hidden one are the same answer. */
export const hseNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

export const hseForbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.');

export const referenceInvalid = (field: string): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    `The value of "${field}" does not name a record you can use.`,
  );
