import { API_CLIENT_ERROR, ApiError } from './errors';
import { isTransient } from './query-client';

/** A declared status that is not the answer the caller asked for. */
export function unexpectedAnswer(operation: string, status: number): ApiError {
  return new ApiError({
    code: API_CLIENT_ERROR.unexpectedStatus,
    message: 'The call did not return the expected answer.',
    operation,
    status,
  });
}

/** An earlier answer survives only a failure that can pass by itself, never a refusal. */
export const unlessRefused = <T>(data: T | undefined, error: unknown): T | undefined =>
  error && !isTransient(error) ? undefined : data;
