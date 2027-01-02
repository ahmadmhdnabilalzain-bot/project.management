/** The refusals of the extension of time record. None says what anything costs. */
import {
  PROBLEM_CODES,
  VARIATION_PROBLEM_CODES,
  type ProblemCode,
  type VariationProblemCode,
} from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

const refuse = (code: ProblemCode | VariationProblemCode, status: number, message: string) =>
  new DomainError(code, status, message);

export const claimNotFound = () => refuse(PROBLEM_CODES.notFound, 404, 'Claim not found.');
export const claimForbidden = () => refuse(PROBLEM_CODES.forbidden, 403, 'You may not do this.');
export const staleClaim = () =>
  refuse(PROBLEM_CODES.staleVersion, 409, 'It has changed. Read it again and retry.');
export const unusableReference = (field: string) =>
  refuse(
    PROBLEM_CODES.referenceInvalid,
    422,
    `The value of "${field}" does not name a record you can use.`,
  );
export const claimNotEditable = () =>
  refuse(
    VARIATION_PROBLEM_CODES.eotNotEditable,
    422,
    'A claim in review, accepted or withdrawn is not changed.',
  );
export const noticeKept = () =>
  refuse(
    VARIATION_PROBLEM_CODES.eotNoticeKept,
    422,
    'A served notice can be corrected, not removed.',
  );
export const noticeIncomplete = () =>
  refuse(
    PROBLEM_CODES.validationFailed,
    422,
    'Say on whom the notice was served and under which clause.',
  );
export const noticeInFuture = () =>
  refuse(PROBLEM_CODES.validationFailed, 422, 'The notice date cannot be after today.');
export const neutralCauseMismatch = () =>
  refuse(
    PROBLEM_CODES.validationFailed,
    422,
    'A neutral cause, and only a neutral cause, says which one it is.',
  );
export const basisRequired = () =>
  refuse(
    VARIATION_PROBLEM_CODES.eotBasisRequired,
    422,
    'Name at least one variation the other parties can read and that was not withdrawn.',
  );
export const daysInvalid = () =>
  refuse(VARIATION_PROBLEM_CODES.eotDaysInvalid, 422, 'Claim between 1 and 3650 days.');
export const determinationInvalid = () =>
  refuse(VARIATION_PROBLEM_CODES.eotDaysInvalid, 422, 'Determine between 0 and 3650 days.');
export const notUnderAssessment = () =>
  refuse(VARIATION_PROBLEM_CODES.eotNotEditable, 422, 'The claim is not with the consultant.');
export const determinationRequired = () =>
  refuse(
    VARIATION_PROBLEM_CODES.eotDeterminationRequired,
    422,
    'State the days you determine before you approve.',
  );
export const noClaimReviewer = () =>
  refuse(
    VARIATION_PROBLEM_CODES.eotReviewerMissing,
    422,
    'Nobody who can sign in may take the next step. Seat the reviewer on the contract first.',
  );
export const weatherGroundNotConfigured = () =>
  refuse(
    VARIATION_PROBLEM_CODES.weatherGroundNotConfigured,
    422,
    'This contract does not offer weather as a ground for more time.',
  );
