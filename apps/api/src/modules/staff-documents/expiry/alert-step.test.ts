import { describe, expect, it } from 'vitest';
import { alertStep } from './alert-step.js';

const OFFSETS = [90, 60, 30, 7];
const at = (daysLeft: number) => alertStep(daysLeft, OFFSETS, 7);

describe('the step a document is at', () => {
  it('is none while it is further away than the first warning', () => {
    expect(at(91)).toBeUndefined();
    expect(at(400)).toBeUndefined();
  });

  it.each([
    [90, 90],
    [61, 90],
    [60, 60],
    [31, 60],
    [30, 30],
    [8, 30],
    [7, 7],
    [1, 7],
  ])('with %i days left is the %i-day warning', (daysLeft, step) => {
    expect(at(daysLeft)).toBe(step);
  });

  it('is 0 on the expiry date and in the week after it, so a missed day is made up once', () => {
    for (const daysLeft of [0, -1, -6]) expect(at(daysLeft)).toBe(0);
  });

  it('then repeats once in every period while expired', () => {
    expect(at(-7)).toBe(-7);
    expect(at(-13)).toBe(-7);
    expect(at(-14)).toBe(-14);
  });

  it('takes the offsets in any order, and only those it is given', () => {
    expect(alertStep(20, [7, 30], 7)).toBe(30);
    expect(alertStep(40, [7, 30], 7)).toBeUndefined();
  });

  it('with no offsets warns from the expiry date on', () => {
    expect(alertStep(1, [], 7)).toBeUndefined();
    expect(alertStep(0, [], 7)).toBe(0);
  });
});
