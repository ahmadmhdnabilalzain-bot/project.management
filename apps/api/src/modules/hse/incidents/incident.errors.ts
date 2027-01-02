import { type CloseBlocker, HSE_PROBLEM_CODES } from '@pm/contracts';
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

export const stageNotAllowed = (detail: string): DomainError =>
  new DomainError(HSE_PROBLEM_CODES.incidentStageNotAllowed, 409, detail);

export const causesIncomplete = (missing: readonly string[]): DomainError =>
  new DomainError(
    HSE_PROBLEM_CODES.incidentCausesIncomplete,
    422,
    `Add a cause of each of these kinds: ${missing.join(', ')}.`,
    { clientParams: { missing: missing.join(',') } },
  );

const BLOCKED: Record<CloseBlocker, string> = {
  notices: 'Say for each authority notice that it was sent, or that it is not required.',
  work_not_resumed: 'Record that the stopped work started again.',
  investigation: 'The investigation is not accepted, or lacks a cause.',
  actions: 'Every corrective and preventive action has to be verified.',
  effectiveness: 'A preventive action still has to prove that it worked.',
};

export const closeBlocked = (blocker: CloseBlocker): DomainError =>
  new DomainError(HSE_PROBLEM_CODES.incidentCloseBlocked, 409, BLOCKED[blocker], {
    clientParams: { blocker },
  });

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

export const costNoContract = (): DomainError =>
  new DomainError(
    HSE_PROBLEM_CODES.incidentCostNoContract,
    422,
    'No contract that you are on covers this company.',
  );

export const costContractRequired = (): DomainError =>
  new DomainError(
    HSE_PROBLEM_CODES.incidentCostContractRequired,
    422,
    'More than one contract is possible. Choose one.',
  );

export const costWithdrawn = (): DomainError =>
  new DomainError(
    HSE_PROBLEM_CODES.incidentCostWithdrawn,
    409,
    'This entry was withdrawn and cannot be changed.',
  );
