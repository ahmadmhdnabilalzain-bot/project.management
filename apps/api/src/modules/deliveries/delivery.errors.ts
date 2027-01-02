import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

export const deliveryNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

export const deliveryForbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.');

export const deliveryReferenceInvalid = (field: string): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    `The value of "${field}" does not name a record you can use.`,
  );

export const deliveryNotExpected = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.deliveryNotExpected,
    422,
    'Only a delivery that is still expected can be changed, received or cancelled.',
  );

export const deliveryNoteRequired = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.deliveryNoteRequired,
    422,
    'Add a photo or scan of the delivery note before you receive the goods.',
  );

export const deliveryLinesMismatch = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.deliveryLinesMismatch,
    422,
    'Give the received quantity of every line of this delivery, each once.',
  );
