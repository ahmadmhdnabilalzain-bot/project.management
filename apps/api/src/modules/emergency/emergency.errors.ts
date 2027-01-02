import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

/** A missing record and a hidden one answer alike. */
export const emergencyNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

export const emergencyForbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.');

export const referenceInvalid = (field: string): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    `The value of "${field}" does not name a record you can use.`,
  );

export const planExists = (): DomainError =>
  new DomainError(PROBLEM_CODES.conflict, 409, 'The project already has an emergency plan.');

export const planEmpty = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.emergencyPlanEmpty,
    422,
    'The plan has no line in any list. Add one before confirming.',
  );

export const listFull = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.emergencyListFull,
    422,
    'This list holds as many lines as it may. Take one off first.',
  );

export const reorderIncomplete = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.emergencyReorderIncomplete,
    422,
    'The new order must name every line of the list once. Read the tree again.',
  );

export const externalInUse = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.conflict,
    409,
    'A call list still calls this service. Take the line off first.',
  );
