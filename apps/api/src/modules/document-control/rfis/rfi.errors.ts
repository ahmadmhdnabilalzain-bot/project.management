import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

export const notFound = () =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The request for information does not exist.');

export const notAllowed = () =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not allowed to do this on this request.');

export const wrongState = () =>
  new DomainError(PROBLEM_CODES.recordStateInvalid, 422, 'The request is not in a state for this.');

export const badReference = (what: string) =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    `The ${what} does not exist in this project.`,
  );

export const nobodyToAnswer = () =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'The company asked has nobody on this project who may answer a request for information.',
  );

export const criticalPathIncomplete = () =>
  new DomainError(
    PROBLEM_CODES.validationFailed,
    422,
    'A request on the critical path says what is blocked and from which day.',
  );

export const addresseeGone = () =>
  new DomainError(
    PROBLEM_CODES.rfiAddresseeGone,
    422,
    'The company asked is no longer on the project. Send the request to another company.',
  );

export const filesBeingChecked = (filename: string) =>
  new DomainError(
    PROBLEM_CODES.rfiFilesBeingChecked,
    422,
    `"${filename}" is still being uploaded or checked. Wait, or remove it.`,
  );

export const fileRefused = (filename: string) =>
  new DomainError(
    PROBLEM_CODES.rfiFileRefused,
    422,
    `"${filename}" did not pass its check. Remove it first.`,
  );

export const fileNotFound = () =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The answer has no such file.');
