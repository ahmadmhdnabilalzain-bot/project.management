import { HSE_PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

export const occurredInFuture = (): DomainError =>
  new DomainError(
    HSE_PROBLEM_CODES.incidentOccurredInFuture,
    422,
    'The time of the incident is in the future.',
  );

export const identifierInText = (field: string): DomainError =>
  new DomainError(
    HSE_PROBLEM_CODES.personalIdentifierInText,
    422,
    `"${field}" holds an identity or passport number. Record who was hurt on their case, not in the text.`,
    { clientParams: { field } },
  );

export const alreadyRecorded = (): DomainError =>
  new DomainError(
    HSE_PROBLEM_CODES.incidentPrivateAlreadyRecorded,
    409,
    'This record of the case was already made.',
  );

export const takesNoRecord = (): DomainError =>
  new DomainError(
    HSE_PROBLEM_CODES.incidentTakesNoRecord,
    409,
    'The incident is past the stage that takes this record.',
  );

export const notClassifiable = (detail: string): DomainError =>
  new DomainError(HSE_PROBLEM_CODES.incidentNotClassifiable, 422, detail);

export const reasonRequired = (): DomainError =>
  new DomainError(HSE_PROBLEM_CODES.incidentReasonRequired, 422, 'Say why the class changes.');

export const noticeNotPending = (): DomainError =>
  new DomainError(
    HSE_PROBLEM_CODES.incidentNoticeNotPending,
    409,
    'This notice is no longer waiting for an answer.',
  );

export const sentOutOfRange = (): DomainError =>
  new DomainError(
    HSE_PROBLEM_CODES.incidentNoticeSentOutOfRange,
    422,
    'The time sent is before the incident or in the future.',
  );
