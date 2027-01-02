import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../errors/domain-error.js';

/**
 * Stable reasons a number cannot be allocated. The same condition always yields the same
 * reason (Standards §5).
 */
export const NUMBERING_ERROR_REASONS = {
  invalidInput: 'INVALID_INPUT',
  projectNotFound: 'PROJECT_NOT_FOUND',
  contractNotFound: 'CONTRACT_NOT_FOUND',
  projectCodeMissing: 'PROJECT_CODE_MISSING',
  storageInvariant: 'STORAGE_INVARIANT',
  scopeMismatch: 'SCOPE_MISMATCH',
  valueMissing: 'VALUE_MISSING',
  patternInvalid: 'PATTERN_INVALID',
  patternCollision: 'PATTERN_COLLISION',
  schemeFrozen: 'SCHEME_FROZEN',
  numberTaken: 'NUMBER_TAKEN',
  staleVersion: 'STALE_VERSION',
  preconditionRequired: 'PRECONDITION_REQUIRED',
  ifMatchInvalid: 'IF_MATCH_INVALID',
  notMainContractor: 'NOT_MAIN_CONTRACTOR',
} as const;

export type NumberingErrorReason =
  (typeof NUMBERING_ERROR_REASONS)[keyof typeof NUMBERING_ERROR_REASONS];

const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_CONFLICT = 409;
const HTTP_PRECONDITION_REQUIRED = 428;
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
  // Also the answer to a company that is not a contracting party of it.
  [NUMBERING_ERROR_REASONS.contractNotFound]: {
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
  [NUMBERING_ERROR_REASONS.valueMissing]: {
    code: PROBLEM_CODES.numberingValueMissing,
    status: HTTP_UNPROCESSABLE,
  },
  [NUMBERING_ERROR_REASONS.patternInvalid]: {
    code: PROBLEM_CODES.numberingPatternInvalid,
    status: HTTP_UNPROCESSABLE,
  },
  [NUMBERING_ERROR_REASONS.patternCollision]: {
    code: PROBLEM_CODES.numberingPatternCollision,
    status: HTTP_UNPROCESSABLE,
  },
  [NUMBERING_ERROR_REASONS.schemeFrozen]: {
    code: PROBLEM_CODES.numberingSchemeFrozen,
    status: HTTP_UNPROCESSABLE,
  },
  [NUMBERING_ERROR_REASONS.numberTaken]: {
    code: PROBLEM_CODES.numberingNumberTaken,
    status: HTTP_UNPROCESSABLE,
  },
  [NUMBERING_ERROR_REASONS.staleVersion]: {
    code: PROBLEM_CODES.staleVersion,
    status: HTTP_CONFLICT,
  },
  [NUMBERING_ERROR_REASONS.preconditionRequired]: {
    code: PROBLEM_CODES.preconditionRequired,
    status: HTTP_PRECONDITION_REQUIRED,
  },
  [NUMBERING_ERROR_REASONS.ifMatchInvalid]: {
    code: PROBLEM_CODES.validationFailed,
    status: HTTP_BAD_REQUEST,
  },
  [NUMBERING_ERROR_REASONS.notMainContractor]: {
    code: PROBLEM_CODES.forbidden,
    status: HTTP_FORBIDDEN,
  },
};

export class NumberingError extends DomainError {
  constructor(
    readonly reason: NumberingErrorReason,
    message: string,
    options?: ConstructorParameters<typeof DomainError>[3],
  ) {
    const { code, status } = NUMBERING_REASON_PROBLEMS[reason];
    super(code, status, message, options);
  }
}

/** `ownerSeries` is named only when the caller may see it; without it the message stays neutral. */
export const numberTaken = (number: string, ownerSeries: string | undefined): NumberingError => {
  const owner = ownerSeries === undefined ? '' : ` in series ${ownerSeries}`;
  return new NumberingError(
    NUMBERING_ERROR_REASONS.numberTaken,
    `The number ${number} already exists${owner} in this project. Ask the project administrator to change the number pattern.`,
    ownerSeries === undefined ? undefined : { clientParams: { series: ownerSeries } },
  );
};
