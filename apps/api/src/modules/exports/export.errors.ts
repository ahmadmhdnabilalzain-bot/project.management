import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

/** One answer for a project, and an export, that is not the caller's to see (D-04). */
export const exportNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

export const exportNotReady = (): DomainError =>
  new DomainError(PROBLEM_CODES.conflict, 409, 'The file is not ready.');

export const formatNotOffered = (): DomainError =>
  new DomainError(PROBLEM_CODES.validationFailed, 422, 'This list has no file in this format.');
