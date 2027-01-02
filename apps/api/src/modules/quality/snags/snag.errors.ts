import { PROBLEM_CODES, QUALITY_PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** A missing snag and a hidden one are the same answer. */
export const snagNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

export const snagForbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.');

export const snagReferenceInvalid = (field: string): DomainError =>
  new DomainError(PROBLEM_CODES.referenceInvalid, 422, `\`${field}\` names nothing you can use.`);

export const snagNotEditable = (): DomainError =>
  new DomainError(
    QUALITY_PROBLEM_CODES.snagNotEditable,
    422,
    'This is no longer edited: the repair is under way or reported.',
  );

export const snagNotOpen = (): DomainError =>
  new DomainError(
    QUALITY_PROBLEM_CODES.snagNotOpen,
    422,
    'Only an open snag is assigned or waived.',
  );

export const proofRequired = (): DomainError =>
  new DomainError(
    QUALITY_PROBLEM_CODES.snagRectificationPhotoRequired,
    422,
    'Add a photo of the repair, taken after the snag was assigned.',
  );

export const noChecker = (): DomainError =>
  new DomainError(
    QUALITY_PROBLEM_CODES.snagNoChecker,
    422,
    'Nobody else on this project can take the next step on this snag.',
  );
