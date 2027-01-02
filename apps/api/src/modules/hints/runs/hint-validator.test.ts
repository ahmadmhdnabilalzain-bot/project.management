import { describe, expect, it } from 'vitest';
import { MoneyInTextError } from '../../../platform/money-guard/index.js';
import type { HintCheck } from '../review/hint-review.port.js';
import { HINT_LIMIT, validateHints } from './hint-validator.js';

const check = {
  id: 'R1-01',
  title: 'Clear width',
  clauses: [{ clauseId: 'c1', codeId: 'FX-FIRE' }],
} as unknown as HintCheck;

const guard = {
  check: (field: string, text: unknown) => {
    if (String(text).includes('AED')) throw new MoneyInTextError(field, 'amount');
  },
};

const candidate = {
  checkId: 'R1-01',
  category: 'dimension',
  message: 'Check the clear width.',
  sheetRef: 'A-101',
  confidence: 'high',
  clauseIds: ['c1'],
};

const judge = (change: object) => validateHints([{ ...candidate, ...change }], [check], guard);

describe('what is kept of a model’s answer', () => {
  it('keeps a hint that rests on a clause of its check', () => {
    expect(judge({}).hints).toMatchObject([{ checkId: 'R1-01', clauses: check.clauses }]);
  });

  it.each([
    ['a check this run does not have', { checkId: 'R9-99' }],
    ['a clause this run did not supply', { clauseIds: ['c1', 'c2'] }],
    ['an amount in the message', { message: 'It costs AED 5,000.' }],
    ['an amount in the sheet reference', { sheetRef: 'AED 5000' }],
    ['markup in the message', { message: '<b>Check</b>' }],
    ['markup in the sheet reference', { sheetRef: '<b>A-101</b>' }],
    ['a link in the sheet reference', { sheetRef: 'www.example.com' }],
    ['a clause named in the message', { message: 'Clause 9.9 asks for this.' }],
    ['a clause named in the sheet reference', { sheetRef: 'Clause 9.9' }],
    ['the code of a supplied clause', { message: 'FX-FIRE asks for this.' }],
  ])('drops %s', (_label, change) => {
    expect(judge(change)).toEqual({ hints: [], dropped: 1 });
  });

  it(`keeps no more than ${String(HINT_LIMIT)}`, () => {
    const many = Array.from({ length: HINT_LIMIT + 2 }, () => candidate);

    expect(validateHints(many, [check], guard)).toMatchObject({ dropped: 2 });
  });
});
