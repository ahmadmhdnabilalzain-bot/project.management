import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEFINITION_KEY_PATTERN,
  FIELD_KEY_PATTERN,
  FUNCTION_NAMES,
  LINT_CODES,
  lintDefinition,
  RESERVED_KEYS,
} from '../src/index.js';
import { OPTIONS, sectionOf, validJson } from './support.js';

const lintClean = (input: unknown): string[] =>
  lintDefinition(input, OPTIONS).issues.map((found) => found.code);

describe('key patterns (design §2.4.1)', () => {
  const lower = fc.constantFrom(...Array.from('abcdefghijklmnopqrstuvwxyz'));
  const tail = fc.constantFrom(...Array.from('abcdefghijklmnopqrstuvwxyz0123456789_'));

  it('accepts every well-formed field key up to 64 characters', () => {
    fc.assert(
      fc.property(lower, fc.array(tail, { maxLength: 63 }), (first, rest) =>
        FIELD_KEY_PATTERN.test(first + rest.join('')),
      ),
      { seed: 11, numRuns: 2_000 },
    );
  });

  it('rejects a key longer than 64, one starting with a digit or underscore, or with a capital or dot', () => {
    for (const bad of ['a'.repeat(65), '1a', '_a', 'Aa', 'a.b', 'a-b', 'a b', '', 'é'])
      expect(FIELD_KEY_PATTERN.test(bad), bad).toBe(false);
    expect(FIELD_KEY_PATTERN.test('a'.repeat(64))).toBe(true);
  });

  it('rejects any string with a character outside the alphabet', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 20 }), (text) => {
        const ok = /^[a-z][a-z0-9_]*$/.test(text) && text.length <= 64;
        return FIELD_KEY_PATTERN.test(text) === ok;
      }),
      { seed: 12, numRuns: 3_000 },
    );
  });

  it('allows dots in a definition key, and only there', () => {
    expect(DEFINITION_KEY_PATTERN.test('quality.wir.rebar')).toBe(true);
    expect(DEFINITION_KEY_PATTERN.test('Quality.wir')).toBe(false);
    expect(DEFINITION_KEY_PATTERN.test('.wir')).toBe(false);
  });

  it('reserves the keywords, every function name and the host-object names', () => {
    for (const word of [
      'true',
      'false',
      'and',
      'or',
      'not',
      'in',
      '__proto__',
      'constructor',
      'prototype',
      ...FUNCTION_NAMES,
    ]) {
      expect(RESERVED_KEYS.has(word), word).toBe(true);
    }
  });

  it('flags a section key that is reserved too', () => {
    const input = validJson();
    sectionOf(input, 'general').key = 'if';
    expect(lintClean(input)).toEqual([LINT_CODES.keyReserved]);
  });
});
