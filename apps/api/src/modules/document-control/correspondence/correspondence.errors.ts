import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

export const notFound = () =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The record does not exist.');

export const notAllowed = () =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not allowed to do this on this record.');

export const wrongState = () =>
  new DomainError(PROBLEM_CODES.recordStateInvalid, 422, 'The record is not in a state for this.');

export const badReference = (what: string) =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    `The ${what} does not exist in this project.`,
  );

export const fileNotFound = () =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The file is not on this record.');

export const nobodyToReceive = () =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'The company written to has nobody on this project who may confirm receipt.',
  );

export const notInstructable = () =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'An instruction goes to a contractor of this project.',
  );

export const replyByPassed = () =>
  new DomainError(
    PROBLEM_CODES.validationFailed,
    422,
    'The day an answer is asked by has passed. Choose a later day.',
  );

export const instructionNeedsDiscipline = () =>
  new DomainError(PROBLEM_CODES.validationFailed, 422, 'An instruction names its trade.');

export const filesNotReady = (filename: string) =>
  new DomainError(
    PROBLEM_CODES.recordStateInvalid,
    422,
    `"${filename}" has not passed its check. Wait, or remove it.`,
  );
