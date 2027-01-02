/** The refusals of the deviation register. None carries an amount. */
import { PROBLEM_CODES, VARIATION_PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

export const deviationNotFound = () =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'Deviation not found.');
export const costNotEntered = () =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'No cost effect has been entered.');
export const deviationAlreadyDecided = () =>
  new DomainError(
    VARIATION_PROBLEM_CODES.deviationAlreadyDecided,
    422,
    'The deviation no longer allows this step.',
  );
export const deviationLocationRequired = () =>
  new DomainError(
    VARIATION_PROBLEM_CODES.deviationLocationRequired,
    422,
    'A mismatch with an approved sample names the place it was found.',
  );
export const deviationBaselineRequired = () =>
  new DomainError(
    VARIATION_PROBLEM_CODES.deviationBaselineRequired,
    422,
    'Name the clause of the specification it departs from.',
  );
export const noDeviationReviewer = () =>
  new DomainError(
    VARIATION_PROBLEM_CODES.deviationReviewerMissing,
    422,
    'Nobody on the contract can take the next step.',
  );
