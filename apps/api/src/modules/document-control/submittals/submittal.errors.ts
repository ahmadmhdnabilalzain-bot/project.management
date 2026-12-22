import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** Why a submittal operation is refused (Standards §5): one reason, one code and status. */
export const SUBMITTAL_ERROR_REASONS = {
  notFound: 'SUBMITTAL_NOT_FOUND',
  notAllowed: 'SUBMITTAL_NOT_ALLOWED',
  stateInvalid: 'SUBMITTAL_STATE_INVALID',
  referenceInvalid: 'SUBMITTAL_REFERENCE_INVALID',
} as const;
export type SubmittalErrorReason =
  (typeof SUBMITTAL_ERROR_REASONS)[keyof typeof SUBMITTAL_ERROR_REASONS];

const PROBLEMS: Readonly<
  Record<SubmittalErrorReason, { readonly code: ProblemCode; readonly status: number }>
> = {
  [SUBMITTAL_ERROR_REASONS.notFound]: { code: PROBLEM_CODES.notFound, status: 404 },
  [SUBMITTAL_ERROR_REASONS.notAllowed]: { code: PROBLEM_CODES.forbidden, status: 403 },
  [SUBMITTAL_ERROR_REASONS.stateInvalid]: { code: PROBLEM_CODES.recordStateInvalid, status: 422 },
  [SUBMITTAL_ERROR_REASONS.referenceInvalid]: {
    code: PROBLEM_CODES.referenceInvalid,
    status: 422,
  },
};

export class SubmittalError extends DomainError {
  constructor(
    readonly reason: SubmittalErrorReason,
    message: string,
  ) {
    const { code, status } = PROBLEMS[reason];
    super(code, status, message);
  }
}

export const notFound = () =>
  new SubmittalError(SUBMITTAL_ERROR_REASONS.notFound, 'The submittal does not exist.');

export const notAllowed = () =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.notAllowed,
    'You are not allowed to do this on this discipline or location.',
  );

export const badReference = (what: string) =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.referenceInvalid,
    `The ${what} does not exist in this project.`,
  );
