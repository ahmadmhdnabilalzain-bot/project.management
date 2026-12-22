import { describe, expect, it } from 'vitest';
import {
  ANSWER_CODES,
  describeFormError,
  EXPR_ERROR_CODES,
  FORM_DEFINITION_INVALID,
  FORM_MESSAGES,
  LINT_CODES,
} from '../src/index.js';

const CODES: readonly string[] = [
  ...Object.values(LINT_CODES),
  ...Object.values(EXPR_ERROR_CODES),
  ...Object.values(ANSWER_CODES),
  FORM_DEFINITION_INVALID,
];

const placeholders = (text: string): string[] =>
  [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort();

describe('bilingual error catalogue', () => {
  it('has_exactly_one_entry_for_every_code', () => {
    expect(Object.keys(FORM_MESSAGES).sort()).toEqual([...new Set(CODES)].sort());
  });

  it.each(CODES)('%s has English and Arabic text with the same placeholders', (code) => {
    const entry = FORM_MESSAGES[code as keyof typeof FORM_MESSAGES];
    expect(entry.en.trim()).not.toBe('');
    expect(entry.ar).toMatch(/\p{Script=Arabic}/u);
    expect(placeholders(entry.ar)).toEqual(placeholders(entry.en));
  });

  it('fills_placeholders_from_the_params', () => {
    expect(describeFormError('ROWS_TOO_FEW', 'en', { limit: 2 })).toContain('2');
    expect(describeFormError('ROWS_TOO_FEW', 'ar', { limit: 2 })).toContain('2');
  });
});
