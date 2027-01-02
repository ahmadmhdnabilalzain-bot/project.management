import { PAYROLL_PROBLEM_CODES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { PAY_RUN_STEPS, type RunForStep, stepRefusal } from './pay-run.steps.js';
import { PAY_RUN_STATUSES } from './vocabulary.js';

const run = (over: Partial<RunForStep> = {}): RunForStep => ({
  status: 'in_review',
  calculatedBy: 'hr',
  submittedBy: 'hr-two',
  blockedLines: 0,
  changedTerms: false,
  ...over,
});

describe('the steps of a pay run', () => {
  it('takes each step from one state only', () => {
    const allowed = PAY_RUN_STEPS.flatMap((step) =>
      PAY_RUN_STATUSES.filter(
        (status) => stepRefusal(step, run({ status }), 'finance') === undefined,
      ).map((status) => `${step} from ${status}`),
    );

    expect(allowed).toEqual([
      'submit from calculated',
      'approve from in_review',
      'return from in_review',
    ]);
  });

  it('refuses the approval of whoever entered pay terms of somebody on the run', () => {
    const state = run({ changedTerms: true });

    expect(stepRefusal('approve', state, 'finance')).toBe(PAYROLL_PROBLEM_CODES.payRunSecondPerson);
    expect(stepRefusal('return', state, 'finance')).toBeUndefined();
  });

  it.each(['hr', 'hr-two'])('refuses the approval of %s, who prepared the run', (userId) => {
    expect(stepRefusal('approve', run(), userId)).toBe(PAYROLL_PROBLEM_CODES.payRunSecondPerson);
    expect(stepRefusal('return', run(), userId)).toBeUndefined();
  });

  it('submits no run with a blocked line', () => {
    const blocked = run({ status: 'calculated', blockedLines: 1 });

    expect(stepRefusal('submit', blocked, 'hr')).toBe(PAYROLL_PROBLEM_CODES.payRunHasBlockedLines);
  });
});
