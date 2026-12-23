import { describe, expect, it } from 'vitest';
import { approvalStillOpen } from './review-chain.js';

const STEPS = [
  { key: 'contractorCheck', stageIndex: 0 },
  { key: 'consultantReview', stageIndex: 1 },
  { key: 'pmcReview', stageIndex: 2 },
  { key: 'clientApproval', stageIndex: 2 },
];
const decided = (...keys: string[]) => new Set(keys);

describe('the approval still open after a step', () => {
  it('is the next stage’s', () => {
    expect(approvalStillOpen(STEPS, 1, decided('contractorCheck', 'consultantReview'))).toBe(
      'pmcReview',
    );
  });

  it('is another step of the same stage that nobody has decided', () => {
    const done = decided('contractorCheck', 'consultantReview', 'pmcReview');
    expect(approvalStillOpen(STEPS, 2, done)).toBe('clientApproval');
  });

  it('is none after the last one', () => {
    expect(
      approvalStillOpen(STEPS.slice(0, 2), 1, decided('contractorCheck', 'consultantReview')),
    ).toBeUndefined();
  });
});
