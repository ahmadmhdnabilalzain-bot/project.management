import { PROBLEM_CODES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  assertRowVersionMatches,
  formatRowVersionEtag,
  parseIfMatch,
  PreconditionRequiredError,
  StaleVersionError,
} from './row-version.js';

const MAX_ROW_VERSION = 2_147_483_647;

describe('formatRowVersionEtag', () => {
  it('writes the row version as a quoted strong validator', () => {
    expect(formatRowVersionEtag(1)).toBe('"1"');
    expect(formatRowVersionEtag(MAX_ROW_VERSION)).toBe('"2147483647"');
  });

  it.each([0, -1, 1.5, Number.NaN, MAX_ROW_VERSION + 1])('refuses %s', (value) => {
    expect(() => formatRowVersionEtag(value)).toThrow(RangeError);
  });
});

describe('parseIfMatch', () => {
  it('reads one strong ETag', () => {
    expect(parseIfMatch('"7"')).toBe(7);
    expect(parseIfMatch(' "12" ')).toBe(12);
    expect(parseIfMatch(['"3"'])).toBe(3);
  });

  it('answers 428 PRECONDITION_REQUIRED when the header is absent', () => {
    expect(() => parseIfMatch(undefined)).toThrow(PreconditionRequiredError);
    try {
      parseIfMatch(undefined);
    } catch (error) {
      expect(error).toMatchObject({ code: PROBLEM_CODES.preconditionRequired, status: 428 });
    }
  });

  it.each([
    ['star, which defeats the check', '*'],
    ['a weak validator', 'W/"7"'],
    ['an unquoted number', '7'],
    ['an empty value', ''],
    ['a list', '"1", "2"'],
    ['zero', '"0"'],
    ['a negative number', '"-1"'],
    ['a fraction', '"1.5"'],
    ['a version above the integer range', '"2147483648"'],
    ['text', '"abc"'],
  ])('answers 400 VALIDATION_FAILED for %s', (_name, header) => {
    expect(() => parseIfMatch(header)).toThrow(
      expect.objectContaining({ code: PROBLEM_CODES.validationFailed, status: 400 }) as Error,
    );
  });

  it('refuses a repeated header as a list', () => {
    expect(() => parseIfMatch(['"1"', '"2"'])).toThrow(
      expect.objectContaining({ code: PROBLEM_CODES.validationFailed }) as Error,
    );
  });
});

describe('assertRowVersionMatches', () => {
  it('passes when the versions are equal', () => {
    expect(() => {
      assertRowVersionMatches(4, 4);
    }).not.toThrow();
  });

  it('answers 409 STALE_VERSION and keeps the current version for logs, not for the message', () => {
    let thrown: unknown;
    try {
      assertRowVersionMatches(4, 9);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(StaleVersionError);
    expect(thrown).toMatchObject({
      code: PROBLEM_CODES.staleVersion,
      status: 409,
      expectedRowVersion: 4,
      currentRowVersion: 9,
    });
    expect((thrown as Error).message).not.toContain('9');
  });
});
