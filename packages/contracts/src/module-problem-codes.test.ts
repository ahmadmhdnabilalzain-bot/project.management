import { describe, expect, it } from 'vitest';
import { CONTRACT_PROBLEM_CODES, CONTRACT_PROBLEM_STATUS } from './contract/problem-codes.js';
import {
  DOCUMENT_CONTROL_PROBLEM_CODES,
  DOCUMENT_CONTROL_PROBLEM_STATUS,
} from './document-control/problem-codes.js';
import { QUALITY_PROBLEM_CODES, QUALITY_PROBLEM_STATUS } from './quality/problem-codes.js';

describe('contract problem codes', () => {
  it('gives_every_code_a_status_of_422_but_the_hidden_value', () => {
    for (const code of Object.values(CONTRACT_PROBLEM_CODES)) {
      const hidden = code === CONTRACT_PROBLEM_CODES.contractValueNotShown;
      expect(CONTRACT_PROBLEM_STATUS[code], code).toBe(hidden ? 403 : 422);
    }
  });
});

describe.each([
  ['contract', CONTRACT_PROBLEM_CODES, CONTRACT_PROBLEM_STATUS],
  ['document control', DOCUMENT_CONTROL_PROBLEM_CODES, DOCUMENT_CONTROL_PROBLEM_STATUS],
  ['quality', QUALITY_PROBLEM_CODES, QUALITY_PROBLEM_STATUS],
] as const)('%s problem codes', (_name, codes, statuses) => {
  it('gives_every_code_a_status_of_422', () => {
    for (const code of Object.values<string>(codes)) {
      expect(statuses[code as keyof typeof statuses], code).toBe(422);
    }
    expect(Object.keys(statuses).sort()).toEqual(Object.values<string>(codes).sort());
  });

  it('makes_each_key_the_camel_case_form_of_its_code', () => {
    for (const [key, code] of Object.entries<string>(codes)) {
      const camel = code
        .toLowerCase()
        .replace(/_([a-z0-9])/g, (_match, letter: string) => letter.toUpperCase());
      expect(key).toBe(camel);
    }
  });
});

it('shares_no_code_between_document_control_and_quality', () => {
  const quality = new Set<string>(Object.values(QUALITY_PROBLEM_CODES));
  expect(Object.values(DOCUMENT_CONTROL_PROBLEM_CODES).filter((code) => quality.has(code))).toEqual(
    [],
  );
});
