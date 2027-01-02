import { describe, expect, it } from 'vitest';
import { shouldSuppress } from './suppression-rule.js';

describe('when verdicts switch a check off', () => {
  it.each([
    [19, 19, false],
    [12, 20, true],
    [11, 20, false],
    [60, 100, true],
  ])('%i of %i wrong or dismissed: %s', (bad, total, expected) => {
    expect(shouldSuppress({ bad, total, badPeople: 2 })).toBe(expected);
  });

  it('never on what one person said alone', () => {
    expect(shouldSuppress({ bad: 40, total: 40, badPeople: 1 })).toBe(false);
  });
});
