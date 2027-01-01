import { DOCUMENT_CONTROL_PROBLEM_CODES as CODES, PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

export const notFound = () =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The decision does not exist.');

export const notAllowed = () =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not allowed to do this on this decision.');

export const notOpen = () =>
  new DomainError(CODES.decisionNotOpen, 422, 'The decision is not open to changes.');

export const badReference = (what: string) =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    `The ${what} does not exist in this project.`,
  );

export const invalidField = (detail: string) =>
  new DomainError(PROBLEM_CODES.validationFailed, 422, detail);

export const sourceKindInvalid = () =>
  new DomainError(
    CODES.decisionSourceKindInvalid,
    422,
    'A decision does not start from that kind of record.',
  );

export const linkKindInvalid = () =>
  new DomainError(CODES.decisionLinkKindInvalid, 422, 'That kind of record cannot be linked.');

export const dueReasonRequired = () =>
  new DomainError(CODES.decisionDueReasonRequired, 422, 'Say why the decision is due that day.');

export const pricedFileRefused = () =>
  new DomainError(
    CODES.decisionAttachmentRoleNotAllowed,
    422,
    'A file with prices belongs to a variation, not to a decision.',
  );
