import { DEVIATION_STATUSES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { closingBlock, deviationActionsOf, type ClosingFacts } from './lifecycle.js';

describe('what a deviation allows', () => {
  it('is edited, withdrawn and assessed only before assessment starts', () => {
    for (const action of ['edit', 'withdraw', 'start_assessment'] as const) {
      const where = DEVIATION_STATUSES.filter((status) =>
        deviationActionsOf(status).includes(action),
      );
      expect(where, action).toEqual(['raised']);
    }
  });

  it('is changed no more once closed, withdrawn or superseded', () => {
    for (const status of ['closed', 'withdrawn', 'superseded'] as const) {
      expect(deviationActionsOf(status)).toEqual([]);
    }
  });
});

const facts: ClosingFacts = {
  decision: 'accepted',
  sourceKind: 'substitution_request',
  hasCost: false,
  hasVariation: false,
  noAdjustmentReason: null,
  conditionsMet: false,
};

describe('closing a deviation', () => {
  it.each<[string, Partial<ClosingFacts>, ReturnType<typeof closingBlock>]>([
    ['accepted without a price', {}, null],
    ['accepted with a price and nothing said', { hasCost: true }, 'cost_unresolved'],
    ['its variation raised', { hasCost: true, hasVariation: true }, null],
    ['a reason why the contract stays', { hasCost: true, noAdjustmentReason: 'Equal' }, null],
    ['conditions still open', { decision: 'accepted_with_conditions' }, 'conditions_open'],
    ['conditions met', { decision: 'accepted_with_conditions', conditionsMet: true }, null],
    ['rejected', { decision: 'rejected_rework', hasCost: true }, null],
    [
      'a sample mismatch accepted outright',
      { sourceKind: 'sample_mismatch' },
      'sample_mismatch_unresolved',
    ],
    [
      'a sample mismatch rejected',
      { sourceKind: 'sample_mismatch', decision: 'rejected_rework' },
      'sample_mismatch_unresolved',
    ],
    [
      'a sample mismatch accepted on conditions that are met',
      { sourceKind: 'sample_mismatch', decision: 'accepted_with_conditions', conditionsMet: true },
      null,
    ],
  ])('%s', (_, change, block) => {
    expect(closingBlock({ ...facts, ...change })).toBe(block);
  });
});
