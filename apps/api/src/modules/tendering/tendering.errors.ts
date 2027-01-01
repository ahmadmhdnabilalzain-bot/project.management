import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';

/** A tender that does not exist and one the caller is not on answer alike. */
export const tenderNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

export const tenderForbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.');

export const parentContractInvalid = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'The value of "parentContractId" does not name a record you can use.',
  );

export const employerInvalid = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'The value of "employerParticipantId" does not name a record you can use.',
  );

/** One answer for an unknown, removed, conflicting or already invited company. */
export const bidderInvalid = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'The value of "bidderOrgId" does not name a company you can invite.',
  );

export const titleRequired = (): RequestValidationError =>
  new RequestValidationError([{ path: 'titleEn', message: 'A title in English or Arabic.' }]);

export const deadlinesOutOfOrder = (): RequestValidationError =>
  new RequestValidationError([
    { path: 'clarificationDeadline', message: 'Questions close no later than bids do.' },
  ]);
