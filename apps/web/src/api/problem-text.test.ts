import { describe, expect, it } from 'vitest';
import { ApiError } from './errors';
import { problemTextKey } from './problem-text';

const failure = (code: string, status: number) =>
  new ApiError({ code, status, message: 'x', operation: 'x' });

describe('the words for a failure', () => {
  it('has its own words for a drawing that cannot be published yet', () => {
    expect(problemTextKey(failure('RESUBMISSION_ACTIONS_OPEN', 422))).toBe(
      'code.RESUBMISSION_ACTIONS_OPEN',
    );
  });

  it('falls back to the status for a code this build does not know', () => {
    expect(problemTextKey(failure('SOMETHING_NEWER', 409))).toBe('status.409');
  });

  it('leaves the general message when neither is known', () => {
    expect(problemTextKey(failure('SOMETHING_NEWER', 418))).toBeUndefined();
    expect(problemTextKey(new TypeError('x'))).toBeUndefined();
  });
});
