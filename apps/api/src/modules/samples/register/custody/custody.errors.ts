import { PROBLEM_CODES, SAMPLE_PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../../platform/errors/domain-error.js';

export const custodyClosed = () =>
  new DomainError(
    SAMPLE_PROBLEM_CODES.custodyClosed,
    422,
    'The sample is gone; nothing more is recorded about it.',
  );

export const custodyLogFull = () =>
  new DomainError(PROBLEM_CODES.recordStateInvalid, 422, 'The custody log is full.');
