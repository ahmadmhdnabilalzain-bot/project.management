import { describe, expect, it } from 'vitest';
import { endOfDubaiDay, reviewDueOn } from './review-due.js';

describe('the date a review is due', () => {
  it('counts 14 calendar days from the date in the UAE', () => {
    expect(reviewDueOn('mas', new Date('2026-12-07T08:00:00Z'))).toBe('2026-12-21');
  });

  it('turns to the next day at midnight in the UAE, four hours before UTC does', () => {
    expect(reviewDueOn('mas', new Date('2026-12-06T19:59:59Z'))).toBe('2026-12-20');
    expect(reviewDueOn('shop_drawing', new Date('2026-12-06T20:00:00Z'))).toBe('2026-12-21');
  });

  it('runs until the end of that day in the UAE', () => {
    expect(endOfDubaiDay(reviewDueOn('mas', new Date('2026-12-07T08:00:00Z'))).toISOString()).toBe(
      '2026-12-21T19:59:59.000Z',
    );
  });
});
