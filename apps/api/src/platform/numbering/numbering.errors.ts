import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../errors/domain-error.js';

/**
 * Stable reasons a number cannot be allocated. The same condition always yields the same
 * reason (Standards §5).
 */
export const NUMBERING_ERROR_REASONS = {
  invalidInput: 'INVALID_INPUT',
  projectNotFound: 'PROJECT_NOT_FOUND',
  projectCodeMissing: 'PROJECT_CODE_MISSING',
  storageInvariant: 'STORAGE_INVARIANT',
  scopeMismatch: 'SCOPE_MISMATCH',
} as const;

export type NumberingErrorReason =
  (typeof NUMBERING_ERROR_REASONS)[keyof typeof NUMBERING_ERROR_REASONS];

const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_UNPROCESSABLE = 422;
const HTTP_INTERNAL = 500;

/**
 * Problem code and status per reason. A project that is missing or hidden from the caller's
 * tenant is 404 NOT_FOUND (an id in the path, HANDOVER "Errors"), and a project without a
 * code cannot be numbered: 422 `PROJECT_CODE_MISSING` (a top-level code, ruling R3).
 */
export const NUMBERING_REASON_PROBLEMS: Readonly<
  Record<NumberingErrorReason, { readonly code: ProblemCode; readonly status: number }>
> = {
  [NUMBERING_ERROR_REASONS.invalidInput]: {
    code: PROBLEM_CODES.validationFailed,
    status: HTTP_BAD_REQUEST,
  },
  [NUMBERING_ERROR_REASONS.projectNotFound]: {
    code: PROBLEM_CODES.notFound,
    status: HTTP_NOT_FOUND,
  },
  [NUMBERING_ERROR_REASONS.projectCodeMissing]: {
    code: PROBLEM_CODES.projectCodeMissing,
    status: HTTP_UNPROCESSABLE,
  },
  [NUMBERING_ERROR_REASONS.storageInvariant]: {
    code: PROBLEM_CODES.internalError,
    status: HTTP_INTERNAL,
  },
  // A caller bug (the transaction was not opened with `withScope` for this project), never user input.
  [NUMBERING_ERROR_REASONS.scopeMismatch]: {
    code: PROBLEM_CODES.internalError,
    status: HTTP_INTERNAL,
  },
};

export class NumberingError extends DomainError {
  constructor(
    readonly reason: NumberingErrorReason,
    message: string,
    options?: { readonly cause?: unknown },
  ) {
    const { code, status } = NUMBERING_REASON_PROBLEMS[reason];
    super(code, status, message, options);
  }
}
