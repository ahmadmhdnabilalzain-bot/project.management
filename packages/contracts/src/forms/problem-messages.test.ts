import { describe, expect, it } from 'vitest';
import { PROBLEM_CODES } from '../problem.js';
import { FORM_PROBLEM_MESSAGES } from './problem-messages.js';

describe('form problem messages', () => {
  it('has an English and an Arabic text for every FORM_ problem code', () => {
    const formCodes = Object.values(PROBLEM_CODES).filter((code) => code.startsWith('FORM_'));

    expect(Object.keys(FORM_PROBLEM_MESSAGES).sort()).toEqual(formCodes.sort());
    for (const { en, ar } of Object.values(FORM_PROBLEM_MESSAGES)) {
      expect(en).toMatch(/[A-Za-z]/);
      expect(ar).toMatch(/[\u0600-\u06ff]/);
      expect(ar).not.toMatch(/[A-Za-z]/);
    }
  });
});
