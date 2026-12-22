import {
  DOCUMENT_CONTROL_PROBLEM_CODES,
  PROBLEM_CODES,
  type DocumentControlProblemCode,
  type ProblemCode,
  type ProblemFieldError,
} from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** Why a submittal operation is refused (Standards §5): one reason, one code and status. */
export const SUBMITTAL_ERROR_REASONS = {
  notFound: 'SUBMITTAL_NOT_FOUND',
  notAllowed: 'SUBMITTAL_NOT_ALLOWED',
  stateInvalid: 'SUBMITTAL_STATE_INVALID',
  referenceInvalid: 'SUBMITTAL_REFERENCE_INVALID',
  filesNotReady: 'SUBMITTAL_FILES_NOT_READY',
  noReviewer: 'SUBMITTAL_NO_REVIEWER',
  incomplete: 'SUBMITTAL_INCOMPLETE',
} as const;
export type SubmittalErrorReason =
  (typeof SUBMITTAL_ERROR_REASONS)[keyof typeof SUBMITTAL_ERROR_REASONS];

const PROBLEMS: Readonly<
  Record<
    SubmittalErrorReason,
    { readonly code: ProblemCode | DocumentControlProblemCode; readonly status: number }
  >
> = {
  [SUBMITTAL_ERROR_REASONS.notFound]: { code: PROBLEM_CODES.notFound, status: 404 },
  [SUBMITTAL_ERROR_REASONS.notAllowed]: { code: PROBLEM_CODES.forbidden, status: 403 },
  [SUBMITTAL_ERROR_REASONS.stateInvalid]: { code: PROBLEM_CODES.recordStateInvalid, status: 422 },
  [SUBMITTAL_ERROR_REASONS.filesNotReady]: {
    code: DOCUMENT_CONTROL_PROBLEM_CODES.submittalFilesNotReady,
    status: 422,
  },
  [SUBMITTAL_ERROR_REASONS.noReviewer]: {
    code: DOCUMENT_CONTROL_PROBLEM_CODES.submittalNoReviewer,
    status: 422,
  },
  [SUBMITTAL_ERROR_REASONS.incomplete]: {
    code: DOCUMENT_CONTROL_PROBLEM_CODES.submittalIncomplete,
    status: 422,
  },
  [SUBMITTAL_ERROR_REASONS.referenceInvalid]: {
    code: PROBLEM_CODES.referenceInvalid,
    status: 422,
  },
};

export class SubmittalError extends DomainError {
  constructor(
    readonly reason: SubmittalErrorReason,
    message: string,
    fieldErrors?: readonly ProblemFieldError[],
  ) {
    const { code, status } = PROBLEMS[reason];
    // A module code is a `code` of the problem body like a shared one (ruling R3).
    super(code as ProblemCode, status, message, fieldErrors && { fieldErrors });
  }
}

export const notFound = () =>
  new SubmittalError(SUBMITTAL_ERROR_REASONS.notFound, 'The submittal does not exist.');

export const notAllowed = () =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.notAllowed,
    'You are not allowed to do this on this discipline or location.',
  );

export const ownWork = () =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.notAllowed,
    'You helped to prepare this, so someone else has to review it.',
  );

export const badReference = (what: string) =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.referenceInvalid,
    `The ${what} does not exist in this project.`,
  );

/** A submit of a draft that lacks something: every missing field at once, in `errors[]`. */
export const submittalIncomplete = (fields: readonly string[]) =>
  new SubmittalError(
    SUBMITTAL_ERROR_REASONS.incomplete,
    'The submittal is not complete.',
    fields.map((path) => ({ path, message: 'Required before this can be submitted.' })),
  );
