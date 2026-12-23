import { describe, expect, it } from 'vitest';
import { resubmissionDue } from './resubmission-due.js';

const returning = { stepKey: 'consultantReview', outcome: 'revise_and_resubmit' };
/** 22:00 UTC on the 6th: already the 7th in the UAE. */
const night = new Date('2026-12-06T22:00:00Z');

describe('the date to send a returned submittal again', () => {
  it('is seven days from today in the UAE when the reviewer names none', () => {
    expect(resubmissionDue(returning, undefined, night)).toBe('2026-12-14');
  });

  it('is the date the reviewer names, from tomorrow on', () => {
    expect(resubmissionDue(returning, '2026-12-08', night)).toBe('2026-12-08');
    expect(() => resubmissionDue(returning, '2026-12-07', night)).toThrow();
  });

  it.each([
    ['an approval', { stepKey: 'consultantReview', outcome: 'approved' }],
    ['the contractor’s own check', { stepKey: 'contractorCheck', outcome: 'revise_and_resubmit' }],
  ])('is not taken with %s', (_what, step) => {
    expect(resubmissionDue(step, undefined, night)).toBeNull();
    expect(() => resubmissionDue(step, '2026-12-20', night)).toThrow();
  });
});
