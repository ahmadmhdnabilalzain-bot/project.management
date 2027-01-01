import { describe, expect, it } from 'vitest';
import { definitionHash, validateDefinition } from '../../../platform/workflow/domain/index.js';
import { approvalStillOpen, DEFAULT_SUBMITTAL_CHAIN } from './review-chain.js';

/**
 * The hash of the default chain at each revision. A tenant gets a changed chain only when the
 * revision is higher than the one it holds: change the chain, raise the revision, add a line here.
 */
const PUBLISHED: Readonly<Record<number, string>> = {
  1: 'eb7ea85f37ea0ff7d815ac38e1293117cb05673366a6f2f6854d0be70df877de',
  2: '3ede1d3b746e1d8e7db48424a0a71c3988c1839f6ff32ec03cf437f20bf29314',
  3: '16b592e972cf7e546dd915cd9e0be285d9befffbd66cfcad8cad3242a166a918',
  4: '22ed6063eecc85b3a1bb511575100afa8eb10983f0f7f8a24ac79aab3e0ac2a7',
};

describe('the default review chain', () => {
  it('has a new revision for every change', () => {
    const definition = validateDefinition(DEFAULT_SUBMITTAL_CHAIN, {});

    expect(definitionHash(definition)).toBe(PUBLISHED[DEFAULT_SUBMITTAL_CHAIN.revision]);
    expect(DEFAULT_SUBMITTAL_CHAIN.revision).toBe(Math.max(...Object.keys(PUBLISHED).map(Number)));
  });
});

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
