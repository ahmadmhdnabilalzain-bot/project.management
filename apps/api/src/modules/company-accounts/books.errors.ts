import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;

export const booksNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, HTTP_NOT_FOUND, 'There is nothing here.');

export const booksAlreadyOpen = (cause: unknown): DomainError =>
  new DomainError(PROBLEM_CODES.conflict, HTTP_CONFLICT, 'The books are already open.', { cause });

export const accountCodeTaken = (cause: unknown): DomainError =>
  new DomainError(PROBLEM_CODES.conflict, HTTP_CONFLICT, 'The chart already has this code.', {
    cause,
  });
