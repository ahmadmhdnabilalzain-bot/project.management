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
    'The company named in "employerParticipantId" is not an active developer of this project. A developer is active once its administrator has signed in.',
  );

/** One answer for an unknown, removed, conflicting or already invited company. */
export const bidderInvalid = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'The value of "bidderOrgId" does not name a company you can invite.',
  );

export const tenderNotDraft = (): DomainError =>
  new DomainError(PROBLEM_CODES.tenderNotDraft, 422, 'The tender can no longer be edited.');

export const invitationAlreadyAnswered = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.invitationAlreadyAnswered,
    422,
    'The invitation has already been answered.',
  );

/** Every member of an invited company reads the tender; only its administrator acts for it. */
export const onlyCompanyAdministrator = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.forbidden,
    403,
    'Only your company’s administrator can answer the invitation.',
  );

export const bidDeadlinePassed = (): DomainError =>
  new DomainError(PROBLEM_CODES.bidDeadlinePassed, 422, 'The bid deadline has passed.');

/** `missing` names what an issue still needs, as the fields of the tender. */
export const packageIncomplete = (missing: readonly string[]): DomainError =>
  new DomainError(PROBLEM_CODES.tenderPackageEmpty, 422, 'The tender package is incomplete.', {
    fieldErrors: missing.map((path) => ({ path, message: 'Needed before the tender is issued.' })),
  });

export const documentNotIssuedForTender = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.itemNotIssuedForTender,
    422,
    'A drawing is not published as issued for tender.',
  );

export const documentInvalid = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'The value of "drawingRevisionId" does not name a record you can use.',
  );

export const titleRequired = (): RequestValidationError =>
  new RequestValidationError([{ path: 'titleEn', message: 'A title in English or Arabic.' }]);

export const deadlinesOutOfOrder = (): RequestValidationError =>
  new RequestValidationError([
    { path: 'clarificationDeadline', message: 'Questions close no later than bids do.' },
  ]);
