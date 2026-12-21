/**
 * Stable machine-readable codes. The `PROGRESS_*` codes that exist in the design's error
 * catalogue (live-progress-report.md §2.8) keep their names. `PROGRESS_INPUT_INVALID` and
 * `PROGRESS_TREE_INVALID` are for callers that pass a malformed value to a pure function: they
 * mean a bug upstream, not a business rule, and the API layer maps them to a 5xx.
 */
export type ProgressErrorCode =
  | 'PROGRESS_WEIGHT_INCOMPLETE'
  | 'PROGRESS_WEIGHT_NOT_POSITIVE'
  | 'PROGRESS_WEIGHT_SUM_INVALID'
  | 'PROGRESS_STEP_ORDER_INVALID'
  | 'PROGRESS_CLAIM_BELOW_CERTIFIED'
  | 'PROGRESS_INPUT_INVALID'
  | 'PROGRESS_TREE_INVALID';

/** Context values are plain scalars so an error serialises into a log line unchanged. */
export type ErrorContext = Readonly<Record<string, string | number | boolean | null>>;

export class ProgressError extends Error {
  readonly code: ProgressErrorCode;
  readonly context: ErrorContext;

  constructor(code: ProgressErrorCode, message: string, context: ErrorContext = {}) {
    super(`${code}: ${message}`);
    this.name = 'ProgressError';
    this.code = code;
    this.context = context;
  }
}

/** A non-fatal observation the caller may surface (design §2.2 step 4, §2.3). */
export interface ProgressWarning {
  readonly code: 'PROGRESS_QUANTITY_CAPPED' | 'PROGRESS_WEIGHT_NEGLIGIBLE';
  readonly context: ErrorContext;
}

export function inputInvalid(field: string, message: string): ProgressError {
  return new ProgressError('PROGRESS_INPUT_INVALID', `${field} ${message}`, { field });
}
