import { PROBLEM_CODES, type ProblemFieldError } from '@pm/contracts';
import type { ZodError } from 'zod';
import { DomainError } from './domain-error.js';

/** The client sent input that does not match the contract (HTTP 400). */
export class RequestValidationError extends DomainError {
  readonly fieldErrors: readonly ProblemFieldError[];

  constructor(fieldErrors: readonly ProblemFieldError[], options?: { readonly cause?: unknown }) {
    super(
      PROBLEM_CODES.validationFailed,
      400,
      'The request does not match the API contract.',
      options,
    );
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
