import { describe, expect, it } from 'vitest';
import { bookingAllows, isValidSlot, outcomeAllowed, type Slot, unanswered } from './rules.js';

const at = (hour: number) => new Date(Date.UTC(2027, 0, 1, hour));
const slot = (kind: Slot['kind']): Slot => ({ kind, startsAt: at(8), endsAt: at(9) });

describe('the booking of an inspection', () => {
  it.each([
    ['accept', 'requested', 'inspector'],
    ['propose', 'requested', 'inspector'],
    ['confirm', 'proposed', 'requester'],
    ['request', 'proposed', 'requester'],
  ] as const)('lets "%s" follow "%s" for the %s', (action, latest, side) => {
    expect(bookingAllows(action, slot(latest))).toBe(side);
  });

  it.each([
    ['accept', 'proposed'],
    ['confirm', 'requested'],
    ['accept', 'accepted'],
    ['propose', 'confirmed'],
    ['request', 'requested'],
  ] as const)('refuses "%s" after "%s"', (action, latest) => {
    expect(bookingAllows(action, slot(latest))).toBeNull();
  });

  it('takes only a time that lies ahead and has a length', () => {
    expect(isValidSlot(at(8), at(9), at(7))).toBe(true);
    expect(isValidSlot(at(8), at(8), at(7))).toBe(false);
    expect(isValidSlot(at(8), at(9), at(8))).toBe(false);
  });
});

describe('the result of an inspection', () => {
  it('is recorded once scheduled; a return also before the time is agreed', () => {
    expect(outcomeAllowed('scheduled', 'approved')).toBe(true);
    expect(outcomeAllowed('submitted', 'approved')).toBe(false);
    expect(outcomeAllowed('submitted', 'rejected')).toBe(false);
    expect(outcomeAllowed('submitted', 'revise_and_resubmit')).toBe(true);
    expect(outcomeAllowed('draft', 'revise_and_resubmit')).toBe(false);
  });

  it('counts the mandatory items without an answer', () => {
    const item = (itemKey: string, mandatory: boolean, answer: 'yes' | 'na' | 'unanswered') => ({
      itemKey,
      mandatory,
      answer,
    });
    expect(
      unanswered([
        item('a', true, 'unanswered'),
        item('b', false, 'unanswered'),
        item('c', true, 'na'),
      ]),
    ).toEqual(['a']);
  });
});
