import { PROBLEM_CODES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { parseIdempotencyKey, redactKey } from './idempotency-key.js';
import { IdempotencyKeyInvalidError, IdempotencyKeyRequiredError } from './idempotency.errors.js';

const KEY = '11111111-1111-4111-8111-111111111111';

describe('parseIdempotencyKey', () => {
  it('reads a quoted key', () => {
    expect(parseIdempotencyKey(`"${KEY}"`, 'required')).toBe(KEY);
    expect(parseIdempotencyKey(`  "${KEY}" `, 'optional')).toBe(KEY);
  });

  it('answers 400 IDEMPOTENCY_KEY_REQUIRED when a required route has no key', () => {
    expect(() => parseIdempotencyKey(undefined, 'required')).toThrow(IdempotencyKeyRequiredError);
    expect(new IdempotencyKeyRequiredError()).toMatchObject({
      code: PROBLEM_CODES.idempotencyKeyRequired,
      status: 400,
    });
  });

  it('lets an optional route run without a key', () => {
    expect(parseIdempotencyKey(undefined, 'optional')).toBeUndefined();
  });

  it.each([
    ['unquoted', KEY],
    ['too short', '"abcdefg"'],
    ['too long', `"${'a'.repeat(65)}"`],
    ['a forbidden character', '"abcdefgh ijkl"'],
    ['empty', ''],
    ['a repeated header', ['"abcdefgh"', '"abcdefgi"']],
  ])(
    'answers 400 IDEMPOTENCY_KEY_INVALID for a key that is %s, on required and optional routes',
    (_name, header) => {
      for (const mode of ['required', 'optional'] as const) {
        expect(() => parseIdempotencyKey(header, mode)).toThrow(IdempotencyKeyInvalidError);
      }
      expect(new IdempotencyKeyInvalidError()).toMatchObject({
        code: PROBLEM_CODES.idempotencyKeyInvalid,
        status: 400,
      });
    },
  );

  it('accepts the whole allowed alphabet at the length limits', () => {
    expect(parseIdempotencyKey('"Aa0._~-x"', 'required')).toBe('Aa0._~-x');
    expect(parseIdempotencyKey(`"${'k'.repeat(64)}"`, 'required')).toHaveLength(64);
  });
});

describe('redactKey', () => {
  it('never returns the whole key', () => {
    const redacted = redactKey(KEY);
    expect(redacted).not.toContain(KEY);
    expect(redacted).not.toContain(KEY.slice(4, 20));
    expect(redacted.startsWith(KEY.slice(0, 4))).toBe(true);
  });
});
