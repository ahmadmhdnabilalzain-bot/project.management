import { PROBLEM_CODES, type ProblemCode, type ProblemFieldError } from '@pm/contracts';
import type { ZodError } from 'zod';
import { DomainError } from './domain-error.js';

/** The client sent input that does not match the contract (HTTP 400). */
export class RequestValidationError extends DomainError {
  readonly fieldErrors: readonly ProblemFieldError[];

  constructor(
    fieldErrors: readonly ProblemFieldError[],
    options?: {
      readonly cause?: unknown;
      /** For a business rule that names the fields at fault (a 422 with its own code). */
      readonly problem?: {
        readonly code: ProblemCode;
        readonly status: number;
        readonly message: string;
      };
    },
  ) {
    const problem = options?.problem ?? {
      code: PROBLEM_CODES.validationFailed,
      status: 400,
      message: 'The request does not match the API contract.',
    };
    super(problem.code, problem.status, problem.message, options);
    this.fieldErrors = fieldErrors;
  }

  static fromZod(error: ZodError): RequestValidationError {
    return new RequestValidationError(
      error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        message: issue.message,
      })),
      { cause: error },
    );
  }
}
