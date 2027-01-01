import { describe, expect, it } from 'vitest';
import { asSigned, papersOf } from './review-papers.js';

const answer = (stepKey: string, outcome: Parameters<typeof papersOf>[1]['outcome']) => ({
  stepId: stepKey,
  stepKey,
  outcome,
});
const printed = (papers: ReturnType<typeof papersOf>) =>
  papers.map((paper) => [paper.decision.stepKey, paper.prints, paper.stamped]);

const consultant = answer('consultantReview', 'approved');
const hse = answer('hseReview', 'approved_with_comments');

describe('what a decision puts on paper', () => {
  it('prints a single review at once, with its stamp', () => {
    expect(printed(papersOf(false, consultant, [consultant]))).toEqual([
      ['consultantReview', 'approved', true],
    ]);
  });

  it('waits for the review beside an approval', () => {
    expect(papersOf(true, consultant, [consultant])).toEqual([]);
    expect(papersOf(true, hse, [hse])).toEqual([]);
  });

  it('does not wait for a step before the pair', () => {
    const check = answer('contractorCheck', 'approved');

    expect(papersOf(true, consultant, [check, consultant])).toEqual([]);
  });

  it.each([
    [consultant, hse],
    [hse, consultant],
  ])('prints both when the second approves, each with the worse code', (first, second) => {
    const papers = printed(papersOf(true, second, [first, second]));

    expect(papers).toHaveLength(2);
    expect(papers).toContainEqual(['consultantReview', 'approved_with_comments', true]);
    expect(papers).toContainEqual(['hseReview', 'approved_with_comments', false]);
  });

  it('prints an answer that sends the submittal back at once, and no approval after it', () => {
    const back = answer('hseReview', 'revise_and_resubmit');

    expect(printed(papersOf(true, back, [consultant, back]))).toEqual([
      ['hseReview', 'revise_and_resubmit', false],
    ]);
    expect(papersOf(true, consultant, [back, consultant])).toEqual([]);
  });
});

describe('a code the reviewer did not give', () => {
  const signature = { reference: 'abc' };

  it('keeps the signature on the stamp where the code is the reviewer’s own', () => {
    const paper = { decision: consultant, prints: consultant.outcome, stamped: true };

    expect(asSigned(paper, 'Sara', signature)).toEqual({
      note: undefined,
      stampSignature: signature,
    });
  });

  it('is said to be the round’s, and is not put over their signature', () => {
    const paper = {
      decision: consultant,
      prints: 'approved_with_comments',
      stamped: true,
    } as const;

    expect(asSigned(paper, 'Sara', signature)).toEqual({
      note:
        'Sara answered A, Approved. The code on this sheet is that of the review as a whole, ' +
        'the worse of its two answers.',
      stampSignature: undefined,
    });
  });
});
