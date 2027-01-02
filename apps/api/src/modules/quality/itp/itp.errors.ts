import { PROBLEM_CODES, QUALITY_PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

type Code = ConstructorParameters<typeof DomainError>[0];

const refused =
  (code: Code, detail: string): (() => DomainError) =>
  () =>
    new DomainError(code, 422, detail);

/** A missing plan and a hidden one are the same answer. */
export const itpNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

export const itpForbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.');

export const noApprover = refused(
  PROBLEM_CODES.referenceInvalid,
  'No consultant on this project can approve this plan.',
);
export const itpNotDraft = refused(QUALITY_PROBLEM_CODES.itpNotDraft, 'The plan is not a draft.');
export const itpNotApproved = refused(
  QUALITY_PROBLEM_CODES.itpNotApproved,
  'The plan is not waiting to be put to use.',
);
export const itpNotActive = refused(QUALITY_PROBLEM_CODES.itpNotActive, 'The plan is not in use.');
export const itpIncomplete = refused(
  QUALITY_PROBLEM_CODES.itpIncomplete,
  'Add at least one point, and say what each one is judged by.',
);
export const holdPointUnreleased = refused(
  QUALITY_PROBLEM_CODES.itpHoldPointUnreleased,
  'A hold point of this plan is not released.',
);
