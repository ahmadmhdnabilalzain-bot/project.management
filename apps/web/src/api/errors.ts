import type { ProblemDetails } from '@pm/contracts';

/** Stable codes for failures that happen in the client, before or instead of a server problem. */
export const API_CLIENT_ERROR = {
  network: 'API_NETWORK_ERROR',
  timeout: 'API_TIMEOUT',
  invalidBody: 'API_INVALID_BODY',
  contractViolation: 'API_CONTRACT_VIOLATION',
  unexpectedStatus: 'API_UNEXPECTED_STATUS',
} as const;

export interface ApiErrorInit {
  readonly code: string;
  readonly message: string;
  readonly operation: string;
  readonly status?: number;
  readonly requestId?: string;
  readonly problem?: ProblemDetails;
  readonly cause?: unknown;
}

/**
 * Every failed API call surfaces as this error: a stable `code` (the server's
 * Problem Details `code`, or an {@link API_CLIENT_ERROR} code), the HTTP status and
 * the request ID to quote to support.
 */
export class ApiError extends Error {
  readonly code: string;
  readonly operation: string;
  readonly status: number | undefined;
  readonly requestId: string | undefined;
  readonly problem: ProblemDetails | undefined;

  constructor(init: ApiErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = 'ApiError';
    this.code = init.code;
    this.operation = init.operation;
    this.status = init.status;
    this.requestId = init.requestId;
    this.problem = init.problem;
  }
}

/**
 * The server will not show this to the person. A refusal is an answer, unlike a lost signal.
 * Hidden and missing are answered alike.
 */
export function isRefusal(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 403);
}
