import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** A missing record and a hidden one answer alike, so each failure has one factory. */
export const chartNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

export const chartForbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.');

export const chartReferenceInvalid = (field: string): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    `The value of "${field}" does not name a record you can use.`,
  );

export const holderConflict = (): DomainError =>
  new DomainError(PROBLEM_CODES.positionHolderConflict, 422, 'The seat already has a holder.');

export const seatHeld = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.positionHeld,
    422,
    'Somebody holds this seat. End the holding first.',
  );
