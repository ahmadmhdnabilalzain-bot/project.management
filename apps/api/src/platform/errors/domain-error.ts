import type { ProblemCode, ProblemDetails } from '@pm/contracts';

/**
 * Base class for expected, typed failures (Standards §4). The `message` is
 * shown to API clients, so it must be safe: no SQL, paths or internals. Put
 * diagnostic detail in `cause`, which only reaches the logs.
 */
export class DomainError extends Error {
  readonly code: ProblemCode;
  readonly status: number;
  /** Machine-readable values for the problem's `params` (conventions section 6): no free text. */
  readonly problemParams: ProblemDetails['params'];

  constructor(
    code: ProblemCode,
    status: number,
    message: string,
    options?: { readonly cause?: unknown; readonly params?: ProblemDetails['params'] },
  ) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
    this.status = status;
    this.problemParams = options?.params;
  }
}
