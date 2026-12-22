import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../errors/domain-error.js';

export const forbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.');

/** The same wording for "missing" and "not allowed to know it exists" (D-04). */
export const notFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');
