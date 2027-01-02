import {
  CLIENT_DECISION_PROBLEM_CODES,
  CONTRACT_PROBLEM_CODES,
  DOCUMENT_CONTROL_PROBLEM_CODES,
  PROBLEM_CODES,
} from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import ar from '../locales/ar/errors.json';
import en from '../locales/en/errors.json';
import { ApiError } from './errors';
import { problemTextKey } from './problem-text';

const failure = (code: string, status: number) =>
  new ApiError({ code, status, message: 'x', operation: 'x' });

describe('the words for a failure', () => {
  const codes = [
    PROBLEM_CODES,
    CLIENT_DECISION_PROBLEM_CODES,
    CONTRACT_PROBLEM_CODES,
    DOCUMENT_CONTROL_PROBLEM_CODES,
  ].flatMap((set) => Object.values(set));

  it.each(codes)('has words for %s in both languages', (code) => {
    expect(problemTextKey(failure(code, 422))).toBe(`code.${code}`);
    for (const locale of [en, ar]) expect(Object.keys(locale.code)).toContain(code);
  });

  it('falls back to the status for a code this build does not know', () => {
    expect(problemTextKey(failure('SOMETHING_NEWER', 409))).toBe('status.409');
  });

  it('leaves the general message when neither is known', () => {
    expect(problemTextKey(failure('SOMETHING_NEWER', 418))).toBeUndefined();
    expect(problemTextKey(new TypeError('x'))).toBeUndefined();
  });
});
