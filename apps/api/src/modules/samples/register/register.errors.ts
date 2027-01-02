import { PROBLEM_CODES, SAMPLE_PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

export const approvedSampleNotFound = () =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The approved sample does not exist.');

export const approvedSampleNotAllowed = () =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You may not change this approved sample.');

export const registerClosedToSuspended = () =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'A suspended company cannot read the register.');

export const approvedSampleNotCurrent = () =>
  new DomainError(
    SAMPLE_PROBLEM_CODES.approvedSampleNotCurrent,
    422,
    'This approval has been superseded or withdrawn.',
  );
