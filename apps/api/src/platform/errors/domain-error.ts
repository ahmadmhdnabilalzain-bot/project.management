import type { ProblemCode, ProblemParams } from '@pm/contracts';

/**
 * Base class for expected, typed failures (Standards §4). The `message` is
 * shown to API clients, so it must be safe: no SQL, paths or internals. Put
 * diagnostic detail in `cause`, which only reaches the logs.
 */
export class DomainError extends Error {
  readonly code: ProblemCode;
  readonly status: number;
  /**
   * Rule-specific scalar values sent to the client as the problem's `params` (conventions section
   * 3): never free text or ids it may not see. A subclass's own diagnostic fields stay server-side.
   */
  readonly clientParams: ProblemParams | undefined;

  constructor(
    code: ProblemCode,
    status: number,
    message: string,
    options?: { readonly cause?: unknown; readonly clientParams?: ProblemParams },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.status = status;
    this.clientParams = options?.clientParams;
  }
}
