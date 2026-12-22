import { describe, expect, it } from 'vitest';
import { isDatabaseUnavailable } from './unavailable.js';

const failure = (message: string, code?: string) =>
  Object.assign(new Error(message), code === undefined ? {} : { code });

describe('isDatabaseUnavailable', () => {
  it.each([
    ['a refused connection', failure('connect ECONNREFUSED', 'ECONNREFUSED')],
    ['a lost connection', failure('Connection terminated unexpectedly')],
    ['a connect timeout', failure('timeout exceeded when trying to connect')],
    ['a server shutting down', failure('terminating connection', '57P01')],
    ['a connection exception', failure('connection failure', '08006')],
    ['no connection slot', failure('too many clients', '53300')],
    ['a wrapped cause', new Error('Failed query', { cause: failure('x', 'ECONNRESET') })],
  ])('is true for %s', (_label, error) => {
    expect(isDatabaseUnavailable(error)).toBe(true);
  });

  it.each([
    ['a constraint violation', failure('duplicate key', '23505')],
    ['a missing table', failure('relation does not exist', '42P01')],
    ['a plain bug', new TypeError('x is not a function')],
    ['not an error', 'ECONNREFUSED'],
  ])('is false for %s', (_label, error) => {
    expect(isDatabaseUnavailable(error)).toBe(false);
  });
});
