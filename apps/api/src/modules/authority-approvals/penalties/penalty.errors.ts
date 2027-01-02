/** Refusals of the penalty commands and reads. */
import { AUTHORITY_PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';

export const penaltyRescinded = (): DomainError =>
  new DomainError(
    AUTHORITY_PROBLEM_CODES.authorityPenaltyRescinded,
    422,
    'A rescinded penalty does not change.',
  );

export const inTheFuture = (path: string): RequestValidationError =>
  new RequestValidationError([{ path, message: 'This date cannot lie in the future.' }]);

export const infectedNotice = (): RequestValidationError =>
  new RequestValidationError([
    {
      path: 'noticeAttachmentId',
      message: 'This file failed the virus check. Upload another one.',
    },
  ]);
