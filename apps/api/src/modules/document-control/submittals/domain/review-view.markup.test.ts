import { describe, expect, it } from 'vitest';
import { mayReadResult } from './review-view.js';

const step = (stepKey: string, stageIndex: number, organisationId: string) => ({
  stepKey,
  stageIndex,
  organisationId,
});
const check = step('contractorCheck', 0, 'contractor');
const consultant = step('consultantReview', 1, 'consultant');
const pmc = step('pmcReview', 2, 'pmc');
const client = step('clientReview', 3, 'client');

describe('who is told the result of a step', () => {
  const round = (pmcStatus: 'open' | 'decided' | 'cancelled' | 'pending') => [
    { ...check, status: 'decided' as const },
    { ...consultant, status: 'decided' as const },
    { ...pmc, status: pmcStatus },
  ];

  it.each(['open', 'decided'] as const)('tells a later reviewer whose step is %s', (status) => {
    expect(mayReadResult(consultant, 'pmc', 'in_review', round(status))).toBe(true);
  });

  it.each(['pending', 'cancelled'] as const)('tells nothing while that step is %s', (status) => {
    expect(mayReadResult(consultant, 'pmc', 'in_review', round(status))).toBe(false);
  });

  it('tells no earlier reviewer what a later one found', () => {
    const open = [...round('decided'), { ...client, status: 'open' as const }];
    expect(mayReadResult(pmc, 'consultant', 'in_review', open)).toBe(false);
    expect(mayReadResult(pmc, 'client', 'in_review', open)).toBe(true);
    expect(mayReadResult(consultant, 'client', 'in_review', open)).toBe(true);
  });

  it('tells the submitter only when the round has ended', () => {
    expect(mayReadResult(consultant, 'contractor', 'in_review', round('open'))).toBe(false);
    expect(mayReadResult(consultant, 'contractor', 'returned', round('decided'))).toBe(true);
  });

  it("never tells anybody else the contractor's internal check", () => {
    expect(mayReadResult(check, 'pmc', 'approved', round('decided'))).toBe(false);
    expect(mayReadResult(check, 'contractor', 'in_review', round('open'))).toBe(true);
  });
});
