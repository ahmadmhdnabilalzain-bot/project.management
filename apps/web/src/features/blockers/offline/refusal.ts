import { ApiError, API_CLIENT_ERROR } from '../../../api/errors';

/** A declared refusal comes back as an answer; the outbox needs it as a failure. */
export function refusal(operation: string, answer: { status: number; data: unknown }): ApiError {
  const { code } = (answer.data ?? {}) as { code?: string };
  return new ApiError({
    code: code ?? API_CLIENT_ERROR.unexpectedStatus,
    message: `${operation} answered ${String(answer.status)}`,
    operation,
    status: answer.status,
  });
}
