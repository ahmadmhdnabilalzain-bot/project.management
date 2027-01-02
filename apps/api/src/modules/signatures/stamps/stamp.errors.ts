import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

export const stampNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'Not found.');

/** `why` stays in the log; the client is told only that the state does not allow it. */
export const stampStateInvalid = (why: string): DomainError =>
  new DomainError(PROBLEM_CODES.stampStateInvalid, 422, `The stamp does not allow this: ${why}.`);

export const stampImageInvalid = (why: string): DomainError =>
  new DomainError(PROBLEM_CODES.stampImageInvalid, 422, `The stamp image is refused: ${why}.`);

export const stampPurposeTaken = (cause: unknown): DomainError =>
  new DomainError(PROBLEM_CODES.stampPurposeTaken, 409, 'A stamp of this purpose already exists.', {
    cause,
  });

export const stampNeedsSignatory = (): DomainError =>
  new DomainError(PROBLEM_CODES.stampNeedsSignatory, 422, 'Nobody may apply the stamp yet.');

export const ownAuthority = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'Nobody authorises themselves.');

export const signatoryUnknown = (): DomainError =>
  new DomainError(PROBLEM_CODES.referenceInvalid, 422, 'The person is not one of the company.', {
    fieldErrors: [{ path: 'userId', message: 'REFERENCE_INVALID' }],
  });

export const scanUnavailable = (cause: unknown): DomainError =>
  new DomainError(PROBLEM_CODES.serviceUnavailable, 503, 'The file could not be scanned.', {
    cause,
  });
