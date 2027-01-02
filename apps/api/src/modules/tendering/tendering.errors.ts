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

export const onlyCompanyAdministratorBids = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.forbidden,
    403,
    'Only your company’s administrator can work on its bid.',
  );

export const bidderNotEligible = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.bidderNotEligible,
    422,
    'Acknowledge the invitation before submitting a bid.',
  );

/** The bid moved between what the caller saw and this request. */
export const bidChanged = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.staleVersion,
    409,
    'The bid has changed since you read it. Read it again.',
  );

export const bidNotSubmitted = (): DomainError =>
  new DomainError(PROBLEM_CODES.conflict, 409, 'There is no submitted bid to withdraw.');

export const bidSecurityMissing = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.bidSecurityMissing,
    422,
    'The tender asks for a bid security and the bid states none.',
  );

/** `paths` names the lines and answers that are missing: the bidder's own data. */
export const bidIncomplete = (paths: readonly string[]): DomainError =>
  new DomainError(PROBLEM_CODES.bidIncomplete, 422, 'The bid is incomplete.', {
    fieldErrors: paths.map((path) => ({ path, message: 'Needed before the bid is submitted.' })),
  });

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

export const openingTooEarly = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.openingTooEarly,
    422,
    'The bids cannot be opened before the deadline has passed.',
  );

export const openingAlreadyDone = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.openingAlreadyDone,
    422,
    'These envelopes have already been opened.',
  );

export const openingNeedsReason = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.openingQuorumNotMet,
    422,
    'Fewer bids than the tender asks for were received. Give a reason before opening them.',
  );

export const openingSetChanged = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.openingSetChanged,
    422,
    'The bids changed while they were being opened. Confirm again.',
  );

export const technicalReleaseDecided = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.technicalReleaseDecided,
    409,
    'The price check of this bid has already been decided.',
  );

export const bidSealed = (): DomainError =>
  new DomainError(PROBLEM_CODES.bidSealed, 422, 'The prices of this tender are still sealed.');
