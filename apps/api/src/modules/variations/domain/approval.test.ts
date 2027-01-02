import { describe, expect, it } from 'vitest';
import { ownerDecides, statusWhenReturned, statusWhileOpen, VARIATION_STEPS } from './approval.js';

describe('who decides', () => {
  it.each([
    [true, false, false],
    [true, true, true],
    [false, false, true],
    [false, true, true],
  ])(
    'with an engineer %s and an owner rule that says %s, the owner decides: %s',
    (engineerPresent, ownerRuleSays, expected) => {
      expect(ownerDecides({ engineerPresent, ownerRuleSays })).toBe(expected);
    },
  );
});

describe('the status of a step', () => {
  it('follows the step that is open', () => {
    expect(statusWhileOpen(VARIATION_STEPS.assessment)).toBe('under_assessment');
    expect(statusWhileOpen(VARIATION_STEPS.owner)).toBe('awaiting_owner');
    expect(statusWhileOpen('somethingElse')).toBeUndefined();
  });

  it('keeps a rejection apart from a return', () => {
    expect(statusWhenReturned('rejected')).toBe('rejected');
    expect(statusWhenReturned('revise_and_resubmit')).toBe('returned');
  });
});
