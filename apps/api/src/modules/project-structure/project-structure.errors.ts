import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

/**
 * Stable reasons a project-structure operation is refused. The same condition
 * always yields the same reason (Standards §5), and each reason maps to one
 * HTTP status and problem code (`REASON_PROBLEMS`).
 *
 * Id rulings (HANDOVER "Errors"): an id in the URL path that is missing or
 * hidden is 404 NOT_FOUND (`PROJECT_NOT_FOUND`, `NODE_NOT_FOUND`); an id in the
 * request body (the parent or new parent) is 422 REFERENCE_INVALID.
 */
export const STRUCTURE_ERROR_REASONS = {
  invalidInput: 'INVALID_INPUT',
  projectNotFound: 'PROJECT_NOT_FOUND',
  nodeNotFound: 'NODE_NOT_FOUND',
  referenceInvalid: 'REFERENCE_INVALID',
  nestingNotAllowed: 'NESTING_NOT_ALLOWED',
  duplicateCode: 'DUPLICATE_SIBLING_CODE',
  rootExists: 'ROOT_EXISTS',
  cycle: 'CYCLE',
  depthExceeded: 'DEPTH_EXCEEDED',
  hasChildren: 'HAS_CHILDREN',
  /** The parent has progress entries, so it cannot get children (raised by a database trigger). */
  hasProgressEntries: 'HAS_PROGRESS_ENTRIES',
} as const;

export type StructureErrorReason =
  (typeof STRUCTURE_ERROR_REASONS)[keyof typeof STRUCTURE_ERROR_REASONS];

const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;

/** Problem code and status per reason: conflicts with existing state are 409, input that cannot apply is 422. */
export const REASON_PROBLEMS: Readonly<
  Record<StructureErrorReason, { readonly code: ProblemCode; readonly status: number }>
> = {
  [STRUCTURE_ERROR_REASONS.invalidInput]: {
    code: PROBLEM_CODES.validationFailed,
    status: HTTP_BAD_REQUEST,
  },
  [STRUCTURE_ERROR_REASONS.projectNotFound]: {
    code: PROBLEM_CODES.notFound,
    status: HTTP_NOT_FOUND,
  },
  [STRUCTURE_ERROR_REASONS.nodeNotFound]: { code: PROBLEM_CODES.notFound, status: HTTP_NOT_FOUND },
  [STRUCTURE_ERROR_REASONS.referenceInvalid]: {
    code: PROBLEM_CODES.referenceInvalid,
    status: HTTP_UNPROCESSABLE,
  },
  [STRUCTURE_ERROR_REASONS.nestingNotAllowed]: {
    code: PROBLEM_CODES.validationFailed,
    status: HTTP_UNPROCESSABLE,
  },
  [STRUCTURE_ERROR_REASONS.duplicateCode]: { code: PROBLEM_CODES.conflict, status: HTTP_CONFLICT },
  [STRUCTURE_ERROR_REASONS.rootExists]: { code: PROBLEM_CODES.conflict, status: HTTP_CONFLICT },
  [STRUCTURE_ERROR_REASONS.cycle]: {
    code: PROBLEM_CODES.validationFailed,
    status: HTTP_UNPROCESSABLE,
  },
  [STRUCTURE_ERROR_REASONS.depthExceeded]: {
    code: PROBLEM_CODES.validationFailed,
    status: HTTP_UNPROCESSABLE,
  },
  [STRUCTURE_ERROR_REASONS.hasChildren]: { code: PROBLEM_CODES.conflict, status: HTTP_CONFLICT },
  [STRUCTURE_ERROR_REASONS.hasProgressEntries]: {
    code: PROBLEM_CODES.progressNodeHasEntries,
    status: HTTP_UNPROCESSABLE,
  },
};

export class ProjectStructureError extends DomainError {
  constructor(
    readonly reason: StructureErrorReason,
    message: string,
    options?: { readonly cause?: unknown },
  ) {
    const { code, status } = REASON_PROBLEMS[reason];
    super(code, status, message, options);
  }
}
