import { describe, expect, it } from 'vitest';
import { AUTHORITY_PROBLEM_CODES, AUTHORITY_PROBLEM_STATUS } from './authority/problem-codes.js';
import {
  CLIENT_DECISION_PROBLEM_CODES,
  CLIENT_DECISION_PROBLEM_STATUS,
} from './client-decisions/problem-codes.js';
import { CONTRACT_PROBLEM_CODES, CONTRACT_PROBLEM_STATUS } from './contract/problem-codes.js';
import {
  DOCUMENT_CONTROL_PROBLEM_CODES,
  DOCUMENT_CONTROL_PROBLEM_STATUS,
} from './document-control/problem-codes.js';
import { HANDOVER_PROBLEM_CODES, HANDOVER_PROBLEM_STATUS } from './handover/problem-codes.js';
import {
  PAYMENT_CLAIM_PROBLEM_CODES,
  PAYMENT_CLAIM_PROBLEM_STATUS,
} from './payment-claims/problem-codes.js';
import { QUALITY_PROBLEM_CODES, QUALITY_PROBLEM_STATUS } from './quality/problem-codes.js';

/** Every code that is not a `422`. A new one needs its line here. */
const NOT_422: Readonly<Record<string, number>> = {
  [CONTRACT_PROBLEM_CODES.contractValueNotShown]: 403,
};

describe.each([
  ['authority', AUTHORITY_PROBLEM_CODES, AUTHORITY_PROBLEM_STATUS],
  ['client decisions', CLIENT_DECISION_PROBLEM_CODES, CLIENT_DECISION_PROBLEM_STATUS],
  ['contract', CONTRACT_PROBLEM_CODES, CONTRACT_PROBLEM_STATUS],
  ['document control', DOCUMENT_CONTROL_PROBLEM_CODES, DOCUMENT_CONTROL_PROBLEM_STATUS],
  ['handover', HANDOVER_PROBLEM_CODES, HANDOVER_PROBLEM_STATUS],
  ['payment claims', PAYMENT_CLAIM_PROBLEM_CODES, PAYMENT_CLAIM_PROBLEM_STATUS],
  ['quality', QUALITY_PROBLEM_CODES, QUALITY_PROBLEM_STATUS],
] as const)('%s problem codes', (_name, codes, statuses) => {
  it('gives_every_code_a_status_of_422_unless_listed', () => {
    for (const code of Object.values<string>(codes)) {
      expect(statuses[code as keyof typeof statuses], code).toBe(NOT_422[code] ?? 422);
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
