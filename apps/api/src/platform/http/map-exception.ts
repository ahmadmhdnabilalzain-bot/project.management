import { HttpException } from '@nestjs/common';
import {
  PROBLEM_CODES,
  type ProblemCode,
  type ProblemDetails,
  problemTypeUri,
} from '@pm/contracts';
import { DomainError } from '../errors/domain-error.js';
import { RequestValidationError } from '../errors/request-validation.error.js';

export interface ProblemContext {
  readonly requestId: string;
  /** Request path without the query string. */
  readonly instance: string;
}

export interface MappedProblem {
  readonly problem: ProblemDetails;
  /** `error` = needs action (5xx); `warn` = the caller's fault (4xx). */
  readonly logLevel: 'error' | 'warn';
}

const TITLES: Readonly<Record<ProblemCode, string>> = {
  [PROBLEM_CODES.badRequest]: 'Bad Request',
  [PROBLEM_CODES.validationFailed]: 'Validation Failed',
  [PROBLEM_CODES.notFound]: 'Not Found',
  [PROBLEM_CODES.methodNotAllowed]: 'Method Not Allowed',
  [PROBLEM_CODES.internalError]: 'Internal Server Error',
  [PROBLEM_CODES.serviceUnavailable]: 'Service Unavailable',
};

const GENERIC_SERVER_DETAIL =
  'An unexpected error occurred. Quote the requestId when contacting support.';

function codeForStatus(status: number): ProblemCode {
  switch (status) {
    case 404:
      return PROBLEM_CODES.notFound;
    case 405:
      return PROBLEM_CODES.methodNotAllowed;
    case 503:
      return PROBLEM_CODES.serviceUnavailable;
    default:
      return status >= 500 ? PROBLEM_CODES.internalError : PROBLEM_CODES.badRequest;
  }
}

function build(
  code: ProblemCode,
  status: number,
  detail: string,
  context: ProblemContext,
  extra: Partial<Pick<ProblemDetails, 'errors'>> = {},
): MappedProblem {
  return {
    problem: {
      type: problemTypeUri(code),
      title: TITLES[code],
      status,
      detail,
      instance: context.instance,
      code,
      requestId: context.requestId,
      ...extra,
    },
    logLevel: status >= 500 ? 'error' : 'warn',
  };
}

/** Fastify raises plain errors carrying `statusCode` for malformed requests (bad JSON, body too large). */
function clientStatusOf(exception: unknown): number | undefined {
  if (typeof exception !== 'object' || exception === null || !('statusCode' in exception)) {
    return undefined;
  }
  const { statusCode } = exception;
  return typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500
    ? statusCode
    : undefined;
}

/**
 * Pure mapping from anything thrown to an RFC 9457 problem. Only messages that
 * are safe for clients are copied; every unrecognised error becomes a generic
 * 500 whose internals stay in the logs.
 */
export function mapExceptionToProblem(exception: unknown, context: ProblemContext): MappedProblem {
  if (exception instanceof RequestValidationError) {
    return build(exception.code, exception.status, exception.message, context, {
      errors: [...exception.fieldErrors],
    });
  }
  if (exception instanceof DomainError) {
    return build(exception.code, exception.status, exception.message, context);
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const code = codeForStatus(status);
    return build(code, status, status >= 500 ? GENERIC_SERVER_DETAIL : exception.message, context);
  }
  const clientStatus = clientStatusOf(exception);
  if (clientStatus !== undefined && exception instanceof Error) {
    return build(codeForStatus(clientStatus), clientStatus, exception.message, context);
  }
  return build(PROBLEM_CODES.internalError, 500, GENERIC_SERVER_DETAIL, context);
}
