import { describe, expect, it } from 'vitest';
import { API_CLIENT_ERROR, ApiError } from './errors';
import { isTransient } from './query-client';

const failure = (code: string, status?: number) =>
  new ApiError({ code, message: 'x', operation: 'x', ...(status === undefined ? {} : { status }) });

describe('what is asked again', () => {
  it.each([
    ['a 401', failure('UNAUTHENTICATED', 401), false],
    ['a 403', failure('PERMISSION_DENIED', 403), false],
    ['a 404', failure('NOT_FOUND', 404), false],
    ['a 503', failure('SERVICE_UNAVAILABLE', 503), true],
    ['no network', failure(API_CLIENT_ERROR.network), true],
    ['a timeout', failure(API_CLIENT_ERROR.timeout), true],
    ['a bug', new TypeError('x'), false],
  ])('%s', (_name, error, expected) => {
    expect(isTransient(error)).toBe(expected);
  });
});
