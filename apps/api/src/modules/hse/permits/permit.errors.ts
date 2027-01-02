import { HSE_PROBLEM_CODES, PROBLEM_CODES, type HseProblemCode } from '@pm/contracts';
import type { ProblemParams } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** A missing permit and a hidden one are the same answer. */
export const permitNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

export const permitForbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.');

export const referenceInvalid = (field: string): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    `The value of "${field}" does not name a record you can use.`,
  );

export const noIssuer = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'Your company has nobody on this project who can issue or authorise this permit.',
  );

const rule =
  (code: HseProblemCode, message: string) =>
  (clientParams?: ProblemParams): DomainError =>
    new DomainError(code, 422, message, clientParams === undefined ? {} : { clientParams });

export const leadTimeNotMet = rule(
  HSE_PROBLEM_CODES.ptwLeadTimeNotMet,
  'This kind of permit has to be requested earlier.',
);
export const notEditable = rule(
  HSE_PROBLEM_CODES.ptwNotEditable,
  'The permit cannot be changed in this state.',
);
export const placeHasReadings = rule(
  HSE_PROBLEM_CODES.ptwPlaceHasReadings,
  'Readings were recorded for this place. Ask for a new permit for another place.',
);
export const prerequisiteUnmet = rule(
  HSE_PROBLEM_CODES.ptwPrerequisiteUnmet,
  'The permit does not meet what its type requires.',
);
export const teamInductionInvalid = rule(
  HSE_PROBLEM_CODES.ptwTeamInductionInvalid,
  'The team is not declared as inducted.',
);
export const conflictAckRequired = rule(
  HSE_PROBLEM_CODES.ptwConflictAckRequired,
  'Another permit overlaps this one. Its issuer has to accept that first.',
);
export const stopStands = rule(
  HSE_PROBLEM_CODES.ptwStopStands,
  'Work of this kind is stopped at this place. It starts again when the stop is lifted.',
);
export const notPendingChecks = rule(
  HSE_PROBLEM_CODES.ptwNotPendingChecks,
  'The permit is not waiting for this decision.',
);
export const validityExceeded = rule(
  HSE_PROBLEM_CODES.ptwValidityExceeded,
  'One period of a permit is at most 24 hours and ends after it starts.',
);
export const totalValidityExceeded = rule(
  HSE_PROBLEM_CODES.ptwTotalValidityExceeded,
  'A permit of this kind does not last that long. Ask for a new permit.',
);
export const renewalNotRequested = rule(
  HSE_PROBLEM_CODES.ptwRenewalNotRequested,
  'Nobody has asked for this period. Ask for it first; a second person approves it.',
);
export const notRenewalDue = rule(
  HSE_PROBLEM_CODES.ptwNotRenewalDue,
  'The permit cannot be renewed now.',
);
export const pastValidity = rule(HSE_PROBLEM_CODES.ptwPastValidity, 'The permit has ended.');
export const notIssued = rule(
  HSE_PROBLEM_CODES.ptwNotIssued,
  'The permit has not been issued and authorised.',
);
export const notActive = rule(HSE_PROBLEM_CODES.ptwNotActive, 'The permit is not active.');
export const notSuspended = rule(HSE_PROBLEM_CODES.ptwNotSuspended, 'The permit is not suspended.');
